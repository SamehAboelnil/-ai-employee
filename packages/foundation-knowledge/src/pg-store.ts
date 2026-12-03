import { and, eq, sql } from "drizzle-orm";
import {
  createDb,
  type Db,
  knowledgeChunks,
  knowledgeDocuments,
  knowledgeSources,
} from "@ai-employee/foundation-db";
import type { KnowledgeSourceType } from "@ai-employee/foundation-contracts";
import type {
  InsertChunkInput,
  KnowledgeChunkRow,
  KnowledgeDocumentRow,
  KnowledgeSourceRow,
  KnowledgeStore,
  UpsertDocumentInput,
} from "./store.js";

function asConfig(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function mapSource(row: typeof knowledgeSources.$inferSelect): KnowledgeSourceRow {
  return {
    id: row.id,
    officeId: row.officeId,
    type: row.type as KnowledgeSourceType,
    configJson: asConfig(row.configJson),
    status: row.status,
    lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
    lastError: row.lastError,
  };
}

function mapDoc(row: typeof knowledgeDocuments.$inferSelect): KnowledgeDocumentRow {
  return {
    id: row.id,
    sourceId: row.sourceId,
    officeId: row.officeId,
    externalKey: row.externalKey,
    title: row.title,
    url: row.url,
    revision: row.revision,
    mirroredS3: row.mirroredS3,
  };
}

function mapChunk(row: typeof knowledgeChunks.$inferSelect): KnowledgeChunkRow {
  return {
    id: row.id,
    documentId: row.documentId,
    officeId: row.officeId,
    ordinal: row.ordinal,
    text: row.text,
    anchor: row.anchor,
    embedding: row.embedding,
    syncedAt: row.syncedAt?.toISOString() ?? null,
  };
}

export class PostgresKnowledgeStore implements KnowledgeStore {
  constructor(private db: Db) {}

  static fromEnv(connectionString?: string): PostgresKnowledgeStore {
    return new PostgresKnowledgeStore(createDb(connectionString));
  }

  async createSource(input: {
    officeId: string;
    type: KnowledgeSourceType;
    configJson?: Record<string, unknown>;
  }): Promise<KnowledgeSourceRow> {
    const [row] = await this.db
      .insert(knowledgeSources)
      .values({
        officeId: input.officeId,
        type: input.type,
        configJson: input.configJson ?? {},
        status: "pending",
      })
      .returning();
    if (!row) throw new Error("failed_to_create_knowledge_source");
    return mapSource(row);
  }

  async getSource(sourceId: string): Promise<KnowledgeSourceRow | null> {
    const [row] = await this.db
      .select()
      .from(knowledgeSources)
      .where(eq(knowledgeSources.id, sourceId))
      .limit(1);
    return row ? mapSource(row) : null;
  }

  async getSourceForOffice(
    officeId: string,
    sourceId: string,
  ): Promise<KnowledgeSourceRow | null> {
    const [row] = await this.db
      .select()
      .from(knowledgeSources)
      .where(
        and(
          eq(knowledgeSources.id, sourceId),
          eq(knowledgeSources.officeId, officeId),
        ),
      )
      .limit(1);
    return row ? mapSource(row) : null;
  }

  async listSources(officeId: string): Promise<KnowledgeSourceRow[]> {
    const rows = await this.db
      .select()
      .from(knowledgeSources)
      .where(eq(knowledgeSources.officeId, officeId));
    return rows.map(mapSource);
  }

  async updateSourceStatus(
    sourceId: string,
    patch: {
      status: string;
      lastSyncAt?: string | null;
      lastError?: string | null;
      configJson?: Record<string, unknown>;
    },
  ): Promise<KnowledgeSourceRow | null> {
    const [row] = await this.db
      .update(knowledgeSources)
      .set({
        status: patch.status,
        lastSyncAt:
          patch.lastSyncAt === undefined
            ? undefined
            : patch.lastSyncAt
              ? new Date(patch.lastSyncAt)
              : null,
        lastError: patch.lastError === undefined ? undefined : patch.lastError,
        configJson: patch.configJson,
      })
      .where(eq(knowledgeSources.id, sourceId))
      .returning();
    return row ? mapSource(row) : null;
  }

  async upsertDocument(input: UpsertDocumentInput): Promise<KnowledgeDocumentRow> {
    const existing = await this.db
      .select()
      .from(knowledgeDocuments)
      .where(
        and(
          eq(knowledgeDocuments.sourceId, input.sourceId),
          eq(knowledgeDocuments.externalKey, input.externalKey),
        ),
      )
      .limit(1);

    if (existing[0]) {
      const [row] = await this.db
        .update(knowledgeDocuments)
        .set({
          title: input.title,
          url: input.url ?? null,
          revision: input.revision ?? null,
          mirroredS3: input.mirroredS3 ?? null,
        })
        .where(eq(knowledgeDocuments.id, existing[0].id))
        .returning();
      if (!row) throw new Error("failed_to_update_knowledge_document");
      return mapDoc(row);
    }

    const [row] = await this.db
      .insert(knowledgeDocuments)
      .values({
        sourceId: input.sourceId,
        officeId: input.officeId,
        externalKey: input.externalKey,
        title: input.title,
        url: input.url ?? null,
        revision: input.revision ?? null,
        mirroredS3: input.mirroredS3 ?? null,
      })
      .returning();
    if (!row) throw new Error("failed_to_create_knowledge_document");
    return mapDoc(row);
  }

  async replaceChunks(
    documentId: string,
    officeId: string,
    chunks: InsertChunkInput[],
  ): Promise<number> {
    await this.db
      .delete(knowledgeChunks)
      .where(eq(knowledgeChunks.documentId, documentId));

    if (chunks.length === 0) return 0;

    await this.db.insert(knowledgeChunks).values(
      chunks.map((c) => ({
        documentId,
        officeId,
        ordinal: c.ordinal,
        text: c.text,
        anchor: c.anchor ?? null,
        embedding: c.embedding,
        syncedAt: new Date(c.syncedAt),
      })),
    );
    return chunks.length;
  }

  async countChunksForSource(sourceId: string): Promise<number> {
    const rows = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(knowledgeChunks)
      .innerJoin(
        knowledgeDocuments,
        eq(knowledgeChunks.documentId, knowledgeDocuments.id),
      )
      .where(eq(knowledgeDocuments.sourceId, sourceId));
    return Number(rows[0]?.count ?? 0);
  }

  async countDocumentsForSource(sourceId: string): Promise<number> {
    const rows = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(knowledgeDocuments)
      .where(eq(knowledgeDocuments.sourceId, sourceId));
    return Number(rows[0]?.count ?? 0);
  }

  async listChunksForOffice(officeId: string) {
    const rows = await this.db
      .select({
        id: knowledgeChunks.id,
        documentId: knowledgeChunks.documentId,
        officeId: knowledgeChunks.officeId,
        ordinal: knowledgeChunks.ordinal,
        text: knowledgeChunks.text,
        anchor: knowledgeChunks.anchor,
        embedding: knowledgeChunks.embedding,
        syncedAt: knowledgeChunks.syncedAt,
        title: knowledgeDocuments.title,
        url: knowledgeDocuments.url,
      })
      .from(knowledgeChunks)
      .innerJoin(
        knowledgeDocuments,
        eq(knowledgeChunks.documentId, knowledgeDocuments.id),
      )
      .where(eq(knowledgeChunks.officeId, officeId));

    return rows.map((r) => ({
      id: r.id,
      documentId: r.documentId,
      officeId: r.officeId,
      ordinal: r.ordinal,
      text: r.text,
      anchor: r.anchor,
      embedding: r.embedding,
      syncedAt: r.syncedAt?.toISOString() ?? null,
      title: r.title,
      url: r.url,
    }));
  }

  /**
   * Native pgvector cosine distance search (<=>).
   * Returns similarity score in [0,1] approx (1 - distance for normalized vectors).
   */
  async searchByEmbedding(
    officeId: string,
    embedding: number[],
    k: number,
  ): Promise<
    Array<{
      chunkId: string;
      documentId: string;
      title: string;
      anchor: string | null;
      url: string | null;
      excerpt: string;
      score: number;
      syncedAt: string | null;
    }>
  > {
    const vectorLiteral = `[${embedding.join(",")}]`;
    const result = await this.db.execute(sql`
      SELECT
        c.id AS chunk_id,
        c.document_id AS document_id,
        d.title AS title,
        c.anchor AS anchor,
        d.url AS url,
        left(c.text, 280) AS excerpt,
        (1 - (c.embedding <=> ${vectorLiteral}::vector))::float8 AS score,
        c.synced_at AS synced_at
      FROM knowledge_chunks c
      INNER JOIN knowledge_documents d ON d.id = c.document_id
      WHERE c.office_id = ${officeId}::uuid
        AND c.embedding IS NOT NULL
      ORDER BY c.embedding <=> ${vectorLiteral}::vector
      LIMIT ${k}
    `);

    const list = Array.isArray(result)
      ? result
      : ((result as { rows?: unknown[] }).rows ?? []);

    return (list as Array<Record<string, unknown>>).map((r) => ({
      chunkId: String(r.chunk_id ?? r.chunkId),
      documentId: String(r.document_id ?? r.documentId),
      title: String(r.title),
      anchor: r.anchor == null ? null : String(r.anchor),
      url: r.url == null ? null : String(r.url),
      excerpt: String(r.excerpt ?? ""),
      score: Number(r.score ?? 0),
      syncedAt:
        r.synced_at == null && r.syncedAt == null
          ? null
          : (r.synced_at ?? r.syncedAt) instanceof Date
            ? ((r.synced_at ?? r.syncedAt) as Date).toISOString()
            : String(r.synced_at ?? r.syncedAt),
    }));
  }
}

export { mapChunk };
