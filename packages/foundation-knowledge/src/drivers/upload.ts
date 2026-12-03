import type { SyncReport } from "@ai-employee/foundation-contracts";
import type { Embedder } from "../embedder.js";
import { ingestDocument } from "../ingest.js";
import type { KnowledgeSourceDriver } from "../retriever.js";
import type { KnowledgeStore } from "../store.js";

export type UploadConfig = {
  title?: string;
  filename?: string;
  content: string;
  contentType?: string;
};

function parseUploadConfig(config: Record<string, unknown>): UploadConfig {
  const content = config.content;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new Error("upload config requires non-empty string `content`");
  }
  return {
    content,
    title: typeof config.title === "string" ? config.title : undefined,
    filename: typeof config.filename === "string" ? config.filename : undefined,
    contentType:
      typeof config.contentType === "string" ? config.contentType : undefined,
  };
}

export class UploadSourceDriver implements KnowledgeSourceDriver {
  readonly type = "upload" as const;

  constructor(
    private store: KnowledgeStore,
    private embedder: Embedder,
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
    if (source.type !== "upload") {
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
      const cfg = parseUploadConfig(source.configJson);
      const title =
        cfg.title ??
        cfg.filename ??
        `Upload ${sourceId.slice(0, 8)}`;
      const externalKey = cfg.filename ?? `upload:${sourceId}`;

      const result = await ingestDocument(this.store, this.embedder, {
        sourceId: source.id,
        officeId: source.officeId,
        externalKey,
        title,
        content: cfg.content,
        url: `upload://${externalKey}`,
      });

      await this.store.updateSourceStatus(sourceId, {
        status: "healthy",
        lastSyncAt: syncedAt,
        lastError: null,
      });

      return {
        sourceId,
        documents: 1,
        chunks: result.chunks,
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
