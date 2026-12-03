import type { SyncReport } from "@ai-employee/foundation-contracts";
import type { Embedder } from "../embedder.js";
import { htmlToText } from "../html-to-text.js";
import { ingestDocument } from "../ingest.js";
import type { KnowledgeSourceDriver } from "../retriever.js";
import type { KnowledgeStore } from "../store.js";
import {
  createGoogleDriveClient,
  type GoogleDriveClient,
} from "./google-drive-client.js";

export type GoogleDriveConfig = {
  /** Drive folder id to sync (required). */
  folderId: string;
  /** Optional file id allowlist. */
  fileIds?: string[];
  /** Optional display title for the source. */
  title?: string;
  /** Max files to pull (default 100). */
  limit?: number;
  /** Optional mime-type allowlist. */
  mimeTypes?: string[];
  /**
   * Office-scoped secrets hint (document-only).
   * Staging injects GOOGLE_* from
   * `ai-employee/office/<officeId>/google_drive`.
   */
  secretsRef?: string;
};

function parseGoogleDriveConfig(
  config: Record<string, unknown>,
): GoogleDriveConfig {
  const folderId = config.folderId;
  if (typeof folderId !== "string" || folderId.trim().length === 0) {
    throw new Error("google_drive config requires non-empty string `folderId`");
  }
  const fileIds = Array.isArray(config.fileIds)
    ? config.fileIds.filter((x): x is string => typeof x === "string")
    : undefined;
  const mimeTypes = Array.isArray(config.mimeTypes)
    ? config.mimeTypes.filter((x): x is string => typeof x === "string")
    : undefined;
  return {
    folderId: folderId.trim(),
    fileIds: fileIds && fileIds.length > 0 ? fileIds : undefined,
    title: typeof config.title === "string" ? config.title : undefined,
    limit:
      typeof config.limit === "number" && Number.isFinite(config.limit)
        ? Math.max(1, Math.floor(config.limit))
        : undefined,
    mimeTypes: mimeTypes && mimeTypes.length > 0 ? mimeTypes : undefined,
    secretsRef:
      typeof config.secretsRef === "string" ? config.secretsRef : undefined,
  };
}

function toPlainText(mimeType: string, content: string): string {
  if (mimeType === "text/html") {
    return htmlToText(content);
  }
  return content;
}

export class GoogleDriveSourceDriver implements KnowledgeSourceDriver {
  readonly type = "google_drive" as const;

  constructor(
    private store: KnowledgeStore,
    private embedder: Embedder,
    private client: GoogleDriveClient = createGoogleDriveClient(),
  ) {}

  async sync(sourceId: string): Promise<SyncReport> {
    const syncedAt = new Date().toISOString();
    const source = await this.store.getSource(sourceId);
    if (!source) {
      return {
        sourceId,
        documents: 0,
        chunks: 0,
        status: "failed",
        error: "source_not_found",
        syncedAt,
      };
    }
    if (source.type !== "google_drive") {
      return {
        sourceId,
        documents: 0,
        chunks: 0,
        status: "failed",
        error: "driver_type_mismatch",
        syncedAt,
      };
    }

    try {
      const cfg = parseGoogleDriveConfig(source.configJson);
      const files = await this.client.listFiles({
        folderId: cfg.folderId,
        fileIds: cfg.fileIds,
        limit: cfg.limit,
        mimeTypes: cfg.mimeTypes,
      });

      let documents = 0;
      let chunks = 0;

      for (const file of files) {
        const content = toPlainText(file.mimeType, file.content);
        if (!content.trim()) continue;
        const result = await ingestDocument(this.store, this.embedder, {
          sourceId: source.id,
          officeId: source.officeId,
          externalKey: `google_drive:${cfg.folderId}:${file.id}`,
          title: file.name,
          content,
          url: file.webViewLink,
          revision: file.modifiedTime,
        });
        documents += 1;
        chunks += result.chunks;
      }

      if (documents === 0) {
        throw new Error("google_drive_empty_folder_or_files");
      }

      await this.store.updateSourceStatus(sourceId, {
        status: "healthy",
        lastSyncAt: syncedAt,
        lastError: null,
      });

      return {
        sourceId,
        documents,
        chunks,
        status: "healthy",
        syncedAt,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.store.updateSourceStatus(sourceId, {
        status: "failed",
        lastSyncAt: syncedAt,
        lastError: message,
      });
      return {
        sourceId,
        documents: 0,
        chunks: 0,
        status: "failed",
        error: message,
        syncedAt,
      };
    }
  }
}

export type { GoogleDriveClient };
export { parseGoogleDriveConfig };
