import type { Citation } from "@ai-employee/foundation-contracts";
import type { Retriever } from "./retriever.js";
import handbook from "./fixtures/handbook.json" with { type: "json" };

type FixtureDoc = {
  documentId: string;
  title: string;
  url?: string;
  chunks: { chunkId: string; anchor?: string; text: string }[];
};

/**
 * Local/fake KB — keyword overlap over fixture handbook chunks.
 * Cite-or-refuse: empty hits when query has no overlap.
 */
export class FixtureRetriever implements Retriever {
  private docs: FixtureDoc[];

  constructor(docs?: FixtureDoc[]) {
    this.docs = docs ?? (handbook as FixtureDoc[]);
  }

  async search(
    _officeId: string,
    query: string,
    opts?: { k?: number },
  ): Promise<Citation[]> {
    const k = opts?.k ?? 3;
    const tokens = tokenize(query);
    if (tokens.length === 0) return [];

    const hits: Citation[] = [];
    const syncedAt = new Date().toISOString();

    for (const doc of this.docs) {
      for (const chunk of doc.chunks) {
        const score = overlapScore(tokens, tokenize(chunk.text));
        if (score <= 0) continue;
        hits.push({
          chunkId: chunk.chunkId,
          documentId: doc.documentId,
          title: doc.title,
          anchor: chunk.anchor,
          url: doc.url,
          excerpt: chunk.text.slice(0, 280),
          score,
          syncedAt,
        });
      }
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, k);
  }
}

const STOP = new Set([
  "the",
  "and",
  "for",
  "are",
  "what",
  "when",
  "who",
  "how",
  "why",
  "you",
  "your",
  "our",
  "with",
  "from",
  "that",
  "this",
  "have",
  "has",
  "was",
  "were",
  "will",
  "can",
  "may",
  "not",
  "any",
  "all",
  "into",
  "about",
]);

/** Minimum overlap ratio to count as a usable KB hit (cite-or-refuse). */
const MIN_USABLE_SCORE = 0.34;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

function overlapScore(query: string[], doc: string[]): number {
  if (query.length === 0) return 0;
  const set = new Set(doc);
  let hit = 0;
  for (const t of query) if (set.has(t)) hit++;
  const score = hit / query.length;
  return score >= MIN_USABLE_SCORE ? score : 0;
}
