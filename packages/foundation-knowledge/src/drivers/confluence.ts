import type { SyncReport } from "@ai-employee/foundation-contracts";
import type { Embedder } from "../embedder.js";
import { htmlToText } from "../html-to-text.js";
import { ingestDocument } from "../ingest.js";
import type { KnowledgeSourceDriver } from "../retriever.js";
import type { KnowledgeStore } from "../store.js";
import {
  createConfluenceClient,
  resolveConfluenceCredentials,
  resolveConfluenceMode,
  type ConfluenceClient,
  type ConfluenceCredentials,
} from "./confluence-client.js";

export type ConfluenceConfig = {
  /** Confluence space key to sync (required). */
  spaceKey: string;
  /** Optional page id allowlist (best-effort ACL). */
  pageIds?: string[];
  /** Optional display title for the source. */
  title?: string;
  /** Override CONFLUENCE_BASE_URL for this source. */
  baseUrl?: string;
  /** Max pages to pull (default 100). */
  limit?: number;
  /**
   * Office-scoped secrets hint (document-only in M0).
   * Staging injects CONFLUENCE_* from
   * `ai-employee/office/<officeId>/confluence`.
   */
  secretsRef?: string;
};

function parseConfluenceConfig(
  config: Record<string, unknown>,
): ConfluenceConfig {
  const spaceKey = config.spaceKey;
  if (typeof spaceKey !== "string" || spaceKey.trim().length === 0) {
    throw new Error("confluence config requires non-empty string `spaceKey`");
  }
  const pageIds = Array.isArray(config.pageIds)
    ? config.pageIds.filter((x): x is string => typeof x === "string")
    : undefined;
  return {
    spaceKey: spaceKey.trim(),
    pageIds: pageIds && pageIds.length > 0 ? pageIds : undefined,
    title: typeof config.title === "string" ? config.title : undefined,
    baseUrl: typeof config.baseUrl === "string" ? config.baseUrl : undefined,
    limit:
      typeof config.limit === "number" && Number.isFinite(config.limit)
        ? Math.max(1, Math.floor(config.limit))
        : undefined,
    secretsRef:
      typeof config.secretsRef === "string" ? config.secretsRef : undefined,
  };
}

export class ConfluenceSourceDriver implements KnowledgeSourceDriver {
  readonly type = "confluence" as const;

  constructor(
    private store: KnowledgeStore,
    private embedder: Embedder,
    private client: ConfluenceClient = createConfluenceClient(),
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
    if (source.type !== "confluence") {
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
      const cfg = parseConfluenceConfig(source.configJson);
      const client = this.resolveClient(cfg);
      const pages = await client.listPages({
        spaceKey: cfg.spaceKey,
        pageIds: cfg.pageIds,
        limit: cfg.limit,
      });

      let documents = 0;
      let chunks = 0;

      for (const page of pages) {
        const content = htmlToText(page.bodyStorage);
        if (!content.trim()) continue;
        const result = await ingestDocument(this.store, this.embedder, {
          sourceId: source.id,
          officeId: source.officeId,
          externalKey: `confluence:${cfg.spaceKey}:${page.id}`,
          title: page.title,
          content,
          url: page.url,
          revision: String(page.version),
        });
        documents += 1;
        chunks += result.chunks;
      }

      if (documents === 0) {
        throw new Error("confluence_empty_space_or_pages");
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

  private resolveClient(cfg: ConfluenceConfig): ConfluenceClient {
    // Injected client (tests) wins unless we need a live baseUrl override.
    if (resolveConfluenceMode() === "mock") {
      return this.client;
    }
    if (!cfg.baseUrl) {
      return this.client;
    }
    const creds = resolveConfluenceCredentials(process.env, {
      baseUrl: cfg.baseUrl,
    });
    return createConfluenceClient({ mode: "live", credentials: creds });
  }
}

export type { ConfluenceClient, ConfluenceCredentials };
export { parseConfluenceConfig };
