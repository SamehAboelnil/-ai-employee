import type { Citation } from "@ai-employee/foundation-contracts";
import type { Retriever } from "./retriever.js";

/**
 * Merge fixture handbook + ingest/vector hits so local/demo Chat can cite
 * synced policy uploads without forcing KB_MODE=vector.
 */
export class MergedRetriever implements Retriever {
  constructor(
    private readonly primary: Retriever,
    private readonly secondary: Retriever,
  ) {}

  async search(
    officeId: string,
    query: string,
    opts?: { k?: number },
  ): Promise<Citation[]> {
    const k = opts?.k ?? 3;
    const [a, b] = await Promise.all([
      this.primary.search(officeId, query, { k }),
      this.secondary.search(officeId, query, { k }).catch(() => [] as Citation[]),
    ]);

    const byChunk = new Map<string, Citation>();
    for (const hit of [...a, ...b]) {
      const prev = byChunk.get(hit.chunkId);
      if (!prev || hit.score > prev.score) {
        byChunk.set(hit.chunkId, hit);
      }
    }

    return [...byChunk.values()]
      .sort((x, y) => y.score - x.score)
      .slice(0, k);
  }
}
