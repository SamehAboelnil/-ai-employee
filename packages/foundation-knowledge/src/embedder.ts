/**
 * Embedding provider used by ingest + vector retrieve.
 * Local stub is deterministic (384-d) for laptop / fixture parity with MockLlmGateway.
 */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
  readonly dimensions: number;
}

export const EMBED_DIMS = 384;

/** Deterministic local stub — no network, AU-safe for M0 laptop. */
export class LocalStubEmbedder implements Embedder {
  readonly dimensions = EMBED_DIMS;

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => fakeEmbed(t, this.dimensions));
  }
}

export function fakeEmbed(text: string, dims: number = EMBED_DIMS): number[] {
  const out = new Array<number>(dims).fill(0);
  const normalized = text.toLowerCase();
  for (let i = 0; i < normalized.length; i++) {
    const idx = normalized.charCodeAt(i) % dims;
    out[idx] = (out[idx] ?? 0) + 1;
  }
  // Mix in token hashes so similar words cluster a bit under cosine.
  for (const token of normalized.split(/[^a-z0-9]+/).filter((t) => t.length > 2)) {
    let h = 0;
    for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) >>> 0;
    const idx = h % dims;
    out[idx] = (out[idx] ?? 0) + 3;
  }
  const norm = Math.sqrt(out.reduce((s, v) => s + v * v, 0)) || 1;
  return out.map((v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export function createEmbedder(mode?: string): Embedder {
  const m = mode ?? process.env.EMBED_MODE ?? "stub";
  if (m === "stub" || m === "local" || m === "mock") {
    return new LocalStubEmbedder();
  }
  // Bedrock/other modes land with LLM lane; stub is safe default.
  console.warn(`EMBED_MODE=${m} not wired — using LocalStubEmbedder`);
  return new LocalStubEmbedder();
}
