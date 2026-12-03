export type TextChunk = {
  ordinal: number;
  text: string;
  anchor?: string;
};

export type ChunkOptions = {
  /** Target max characters per chunk (approx). */
  maxChars?: number;
  /** Overlap characters between adjacent chunks. */
  overlap?: number;
};

const DEFAULT_MAX = 800;
const DEFAULT_OVERLAP = 120;

/**
 * Heading/section-aware chunker with overlap.
 * Splits on markdown-ish headings / blank-line paragraphs, then packs with overlap.
 */
export function chunkText(raw: string, opts?: ChunkOptions): TextChunk[] {
  const maxChars = opts?.maxChars ?? DEFAULT_MAX;
  const overlap = opts?.overlap ?? DEFAULT_OVERLAP;
  const cleaned = raw.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];

  const sections = splitSections(cleaned);
  const chunks: TextChunk[] = [];
  let ordinal = 0;

  for (const section of sections) {
    const pieces = packSection(section.body, maxChars, overlap);
    for (let i = 0; i < pieces.length; i++) {
      const text = pieces[i]!;
      const anchor =
        section.heading != null
          ? slugify(section.heading) + (pieces.length > 1 ? `-${i + 1}` : "")
          : pieces.length > 1
            ? `part-${ordinal + 1}`
            : undefined;
      chunks.push({ ordinal, text, anchor });
      ordinal += 1;
    }
  }

  return chunks;
}

type Section = { heading?: string; body: string };

function splitSections(text: string): Section[] {
  const lines = text.split("\n");
  const sections: Section[] = [];
  let heading: string | undefined;
  let buf: string[] = [];

  const flush = () => {
    const body = buf.join("\n").trim();
    if (body || heading) {
      sections.push({ heading, body: body || heading || "" });
    }
    heading = undefined;
    buf = [];
  };

  for (const line of lines) {
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (headingMatch) {
      flush();
      heading = headingMatch[2]!.trim();
      continue;
    }
    buf.push(line);
  }
  flush();

  if (sections.length === 0) {
    return [{ body: text }];
  }
  return sections;
}

function packSection(body: string, maxChars: number, overlap: number): string[] {
  if (body.length <= maxChars) return [body];

  const paras = body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const units = paras.length > 1 ? paras : splitBySentences(body);
  const out: string[] = [];
  let current = "";

  for (const unit of units) {
    if (unit.length > maxChars) {
      if (current) {
        out.push(current);
        current = "";
      }
      out.push(...hardSplit(unit, maxChars, overlap));
      continue;
    }
    if (!current) {
      current = unit;
      continue;
    }
    if (current.length + 1 + unit.length <= maxChars) {
      current = `${current}\n\n${unit}`;
    } else {
      out.push(current);
      const overlapText = current.slice(Math.max(0, current.length - overlap));
      current = overlapText ? `${overlapText}\n\n${unit}` : unit;
      if (current.length > maxChars) {
        out.push(...hardSplit(current, maxChars, overlap));
        current = "";
      }
    }
  }
  if (current) {
    if (current.length > maxChars) out.push(...hardSplit(current, maxChars, overlap));
    else out.push(current);
  }
  return out.length > 0 ? out : [body.slice(0, maxChars)];
}

function splitBySentences(text: string): string[] {
  const parts = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.length > 0 ? parts : [text];
}

function hardSplit(text: string, maxChars: number, overlap: number): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const end = Math.min(text.length, i + maxChars);
    out.push(text.slice(i, end));
    if (end >= text.length) break;
    i = Math.max(i + 1, end - overlap);
  }
  return out;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}
