import type { Citation } from "@ai-employee/foundation-contracts";
import {
  cosineSimilarity,
  type Embedder,
  createEmbedder,
} from "./embedder.js";
import type { Retriever } from "./retriever.js";
import type { KnowledgeStore } from "./store.js";
import { PostgresKnowledgeStore } from "./pg-store.js";

const MIN_USABLE_SCORE = 0.25;

export type VectorRetrieverOptions = {
  store: KnowledgeStore;
  embedder?: Embedder;
  minScore?: number;
};

/**
 * Retriever over ingested chunks — cosine over stub/pgvector embeddings.
 * Surfaces syncedAt on every Citation.
 */
export class VectorRetriever implements Retriever {
  private embedder: Embedder;
  private minScore: number;

  constructor(private opts: VectorRetrieverOptions) {
    this.embedder = opts.embedder ?? createEmbedder();
    this.minScore = opts.minScore ?? MIN_USABLE_SCORE;
  }

  async search(
    officeId: string,
    query: string,
    opts?: { k?: number },
  ): Promise<Citation[]> {
    const k = opts?.k ?? 3;
    const q = query.trim();
    if (!q) return [];

    const [queryVec] = await this.embedder.embed([q]);
    if (!queryVec) return [];

    if (this.opts.store instanceof PostgresKnowledgeStore) {
      const rows = await this.opts.store.searchByEmbedding(officeId, queryVec, k);
      return rows
        .filter((r) => r.score >= this.minScore)
        .map((r) => ({
          chunkId: r.chunkId,
          documentId: r.documentId,
          title: r.title,
          anchor: r.anchor ?? undefined,
          url: r.url ?? undefined,
          excerpt: r.excerpt,
          score: r.score,
          syncedAt: r.syncedAt ?? undefined,
        }));
    }

    const chunks = await this.opts.store.listChunksForOffice(officeId);
    const hits: Citation[] = [];
    for (const chunk of chunks) {
      if (!chunk.embedding || chunk.embedding.length === 0) continue;
      const score = cosineSimilarity(queryVec, chunk.embedding);
      if (score < this.minScore) continue;
      hits.push({
        chunkId: chunk.id,
        documentId: chunk.documentId,
        title: chunk.title,
        anchor: chunk.anchor ?? undefined,
        url: chunk.url ?? undefined,
        excerpt: chunk.text.slice(0, 280),
        score,
        syncedAt: chunk.syncedAt ?? undefined,
      });
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, k);
  }
}
