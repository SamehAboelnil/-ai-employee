import { randomUUID } from "node:crypto";
import type { KnowledgeSourceType } from "@ai-employee/foundation-contracts";

export type KnowledgeSourceRow = {
  id: string;
  officeId: string;
  type: KnowledgeSourceType;
  configJson: Record<string, unknown>;
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
};

export type KnowledgeDocumentRow = {
  id: string;
  sourceId: string;
  officeId: string;
  externalKey: string;
  title: string;
  url: string | null;
  revision: string | null;
  mirroredS3: string | null;
};

export type KnowledgeChunkRow = {
  id: string;
  documentId: string;
  officeId: string;
  ordinal: number;
  text: string;
  anchor: string | null;
  embedding: number[] | null;
  syncedAt: string | null;
};

export type UpsertDocumentInput = {
  sourceId: string;
  officeId: string;
  externalKey: string;
  title: string;
  url?: string | null;
  revision?: string | null;
  mirroredS3?: string | null;
};

export type InsertChunkInput = {
  documentId: string;
  officeId: string;
  ordinal: number;
  text: string;
  anchor?: string | null;
  embedding: number[];
  syncedAt: string;
};

/**
 * Persistence for knowledge sources / docs / chunks.
 * Memory for tests; Postgres+pgvector for real sync.
 */
export interface KnowledgeStore {
  createSource(input: {
    officeId: string;
    type: KnowledgeSourceType;
    configJson?: Record<string, unknown>;
  }): Promise<KnowledgeSourceRow>;

  getSource(sourceId: string): Promise<KnowledgeSourceRow | null>;

  getSourceForOffice(
    officeId: string,
    sourceId: string,
  ): Promise<KnowledgeSourceRow | null>;

  listSources(officeId: string): Promise<KnowledgeSourceRow[]>;

  updateSourceStatus(
    sourceId: string,
    patch: {
      status: string;
      lastSyncAt?: string | null;
      lastError?: string | null;
      configJson?: Record<string, unknown>;
    },
  ): Promise<KnowledgeSourceRow | null>;

  upsertDocument(input: UpsertDocumentInput): Promise<KnowledgeDocumentRow>;

  replaceChunks(
    documentId: string,
    officeId: string,
    chunks: InsertChunkInput[],
  ): Promise<number>;

  countChunksForSource(sourceId: string): Promise<number>;

  countDocumentsForSource(sourceId: string): Promise<number>;

  listChunksForOffice(officeId: string): Promise<
    Array<
      KnowledgeChunkRow & {
        title: string;
        url: string | null;
        documentId: string;
      }
    >
  >;
}

export class MemoryKnowledgeStore implements KnowledgeStore {
  sources = new Map<string, KnowledgeSourceRow>();
  documents = new Map<string, KnowledgeDocumentRow>();
  chunks = new Map<string, KnowledgeChunkRow>();

  async createSource(input: {
    officeId: string;
    type: KnowledgeSourceType;
    configJson?: Record<string, unknown>;
  }): Promise<KnowledgeSourceRow> {
    const row: KnowledgeSourceRow = {
      id: randomUUID(),
      officeId: input.officeId,
      type: input.type,
      configJson: input.configJson ?? {},
      status: "pending",
      lastSyncAt: null,
      lastError: null,
    };
    this.sources.set(row.id, row);
    return { ...row, configJson: { ...row.configJson } };
  }

  async getSource(sourceId: string): Promise<KnowledgeSourceRow | null> {
    const row = this.sources.get(sourceId);
    return row ? { ...row, configJson: { ...row.configJson } } : null;
  }

  async getSourceForOffice(
    officeId: string,
    sourceId: string,
  ): Promise<KnowledgeSourceRow | null> {
    const row = await this.getSource(sourceId);
    if (!row || row.officeId !== officeId) return null;
    return row;
  }

  async listSources(officeId: string): Promise<KnowledgeSourceRow[]> {
    return [...this.sources.values()]
      .filter((s) => s.officeId === officeId)
      .map((s) => ({ ...s, configJson: { ...s.configJson } }));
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
    const row = this.sources.get(sourceId);
    if (!row) return null;
    row.status = patch.status;
    if (patch.lastSyncAt !== undefined) row.lastSyncAt = patch.lastSyncAt;
    if (patch.lastError !== undefined) row.lastError = patch.lastError;
    if (patch.configJson !== undefined) row.configJson = patch.configJson;
    return { ...row, configJson: { ...row.configJson } };
  }

  async upsertDocument(input: UpsertDocumentInput): Promise<KnowledgeDocumentRow> {
    for (const doc of this.documents.values()) {
      if (doc.sourceId === input.sourceId && doc.externalKey === input.externalKey) {
        doc.title = input.title;
        doc.url = input.url ?? null;
        doc.revision = input.revision ?? null;
        doc.mirroredS3 = input.mirroredS3 ?? null;
        return { ...doc };
      }
    }
    const row: KnowledgeDocumentRow = {
      id: randomUUID(),
      sourceId: input.sourceId,
      officeId: input.officeId,
      externalKey: input.externalKey,
      title: input.title,
      url: input.url ?? null,
      revision: input.revision ?? null,
      mirroredS3: input.mirroredS3 ?? null,
    };
    this.documents.set(row.id, row);
    return { ...row };
  }

  async replaceChunks(
    documentId: string,
    officeId: string,
    chunks: InsertChunkInput[],
  ): Promise<number> {
    for (const [id, chunk] of this.chunks) {
      if (chunk.documentId === documentId) this.chunks.delete(id);
    }
    for (const c of chunks) {
      const row: KnowledgeChunkRow = {
        id: randomUUID(),
        documentId,
        officeId,
        ordinal: c.ordinal,
        text: c.text,
        anchor: c.anchor ?? null,
        embedding: c.embedding,
        syncedAt: c.syncedAt,
      };
      this.chunks.set(row.id, row);
    }
    return chunks.length;
  }

  async countChunksForSource(sourceId: string): Promise<number> {
    const docIds = new Set(
      [...this.documents.values()]
        .filter((d) => d.sourceId === sourceId)
        .map((d) => d.id),
    );
    return [...this.chunks.values()].filter((c) => docIds.has(c.documentId)).length;
  }

  async countDocumentsForSource(sourceId: string): Promise<number> {
    return [...this.documents.values()].filter((d) => d.sourceId === sourceId).length;
  }

  async listChunksForOffice(officeId: string) {
    const docs = new Map(
      [...this.documents.values()]
        .filter((d) => d.officeId === officeId)
        .map((d) => [d.id, d]),
    );
    return [...this.chunks.values()]
      .filter((c) => c.officeId === officeId && docs.has(c.documentId))
      .map((c) => {
        const doc = docs.get(c.documentId)!;
        return {
          ...c,
          embedding: c.embedding ? [...c.embedding] : null,
          title: doc.title,
          url: doc.url,
          documentId: doc.id,
        };
      });
  }
}
