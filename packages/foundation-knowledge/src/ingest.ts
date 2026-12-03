import { createHash } from "node:crypto";
import type { Embedder } from "./embedder.js";
import { chunkText } from "./chunking.js";
import type { KnowledgeStore } from "./store.js";

export type IngestDocumentInput = {
  sourceId: string;
  officeId: string;
  externalKey: string;
  title: string;
  content: string;
  url?: string | null;
  revision?: string | null;
};

/**
 * Shared ingest path: chunk → embed → persist chunks (pgvector or memory).
 */
export async function ingestDocument(
  store: KnowledgeStore,
  embedder: Embedder,
  input: IngestDocumentInput,
): Promise<{ documentId: string; chunks: number }> {
  const pieces = chunkText(input.content);
  const syncedAt = new Date().toISOString();
  const revision =
    input.revision ??
    createHash("sha256").update(input.content).digest("hex").slice(0, 16);

  const doc = await store.upsertDocument({
    sourceId: input.sourceId,
    officeId: input.officeId,
    externalKey: input.externalKey,
    title: input.title,
    url: input.url ?? null,
    revision,
  });

  if (pieces.length === 0) {
    await store.replaceChunks(doc.id, input.officeId, []);
    return { documentId: doc.id, chunks: 0 };
  }

  const embeddings = await embedder.embed(pieces.map((p) => p.text));
  const count = await store.replaceChunks(
    doc.id,
    input.officeId,
    pieces.map((p, i) => ({
      documentId: doc.id,
      officeId: input.officeId,
      ordinal: p.ordinal,
      text: p.text,
      anchor: p.anchor ?? null,
      embedding: embeddings[i] ?? [],
      syncedAt,
    })),
  );

  return { documentId: doc.id, chunks: count };
}
