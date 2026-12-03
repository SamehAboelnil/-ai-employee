import { z } from "zod";

export const CitationSchema = z.object({
  chunkId: z.string(),
  documentId: z.string(),
  title: z.string(),
  anchor: z.string().optional(),
  url: z.string().optional(),
  excerpt: z.string(),
  score: z.number(),
  syncedAt: z.string().datetime().optional(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const KnowledgeSourceTypeSchema = z.enum([
  "upload",
  "url",
  "confluence",
  "google_drive",
]);
export type KnowledgeSourceType = z.infer<typeof KnowledgeSourceTypeSchema>;

export const SyncReportSchema = z.object({
  sourceId: z.string(),
  documents: z.number().int().nonnegative(),
  chunks: z.number().int().nonnegative(),
  status: z.enum(["healthy", "failed"]),
  error: z.string().optional(),
  syncedAt: z.string().datetime(),
});
export type SyncReport = z.infer<typeof SyncReportSchema>;
