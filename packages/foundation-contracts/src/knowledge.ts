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

export const UploadSourceConfigSchema = z.object({
  content: z.string().min(1),
  title: z.string().optional(),
  filename: z.string().optional(),
  contentType: z.string().optional(),
});
export type UploadSourceConfig = z.infer<typeof UploadSourceConfigSchema>;

export const UrlSourceConfigSchema = z.object({
  url: z.string().url(),
  title: z.string().optional(),
});
export type UrlSourceConfig = z.infer<typeof UrlSourceConfigSchema>;

export const ConfluenceSourceConfigSchema = z.object({
  spaceKey: z.string().min(1),
  pageIds: z.array(z.string().min(1)).optional(),
  title: z.string().optional(),
  baseUrl: z.string().url().optional(),
  limit: z.number().int().positive().max(500).optional(),
  /** Document-only hint; credentials stay in CONFLUENCE_* / Secrets Manager. */
  secretsRef: z.string().optional(),
});
export type ConfluenceSourceConfig = z.infer<
  typeof ConfluenceSourceConfigSchema
>;

export const GoogleDriveSourceConfigSchema = z.object({
  folderId: z.string().min(1),
  fileIds: z.array(z.string().min(1)).optional(),
  title: z.string().optional(),
  limit: z.number().int().positive().max(500).optional(),
  mimeTypes: z.array(z.string().min(1)).optional(),
  /** Document-only hint; credentials stay in GOOGLE_* / Secrets Manager. */
  secretsRef: z.string().optional(),
});
export type GoogleDriveSourceConfig = z.infer<
  typeof GoogleDriveSourceConfigSchema
>;

export const RegisterKnowledgeSourceSchema = z.object({
  type: KnowledgeSourceTypeSchema,
  config: z.record(z.unknown()).default({}),
});
export type RegisterKnowledgeSource = z.infer<
  typeof RegisterKnowledgeSourceSchema
>;
