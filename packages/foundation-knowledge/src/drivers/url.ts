import type { SyncReport } from "@ai-employee/foundation-contracts";
import type { Embedder } from "../embedder.js";
import { htmlToText } from "../html-to-text.js";
import { ingestDocument } from "../ingest.js";
import type { KnowledgeSourceDriver } from "../retriever.js";
import type { KnowledgeStore } from "../store.js";

export type UrlConfig = {
  url: string;
  title?: string;
};

export type UrlFetcher = (url: string) => Promise<{
  body: string;
  contentType?: string;
  finalUrl?: string;
}>;

function parseUrlConfig(config: Record<string, unknown>): UrlConfig {
  const url = config.url;
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    throw new Error("url config requires http(s) `url`");
  }
  return {
    url,
    title: typeof config.title === "string" ? config.title : undefined,
  };
}

const defaultFetcher: UrlFetcher = async (url) => {
  const res = await fetch(url, {
    redirect: "follow",
    headers: { Accept: "text/plain, text/markdown, text/html;q=0.8, */*;q=0.5" },
  });
  if (!res.ok) {
    throw new Error(`url_fetch_failed:${res.status}`);
  }
  const contentType = res.headers.get("content-type") ?? undefined;
  const body = await res.text();
  return { body, contentType, finalUrl: res.url };
};

export class UrlSourceDriver implements KnowledgeSourceDriver {
  readonly type = "url" as const;

  constructor(
    private store: KnowledgeStore,
    private embedder: Embedder,
    private fetcher: UrlFetcher = defaultFetcher,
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
    if (source.type !== "url") {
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
      const cfg = parseUrlConfig(source.configJson);
      const fetched = await this.fetcher(cfg.url);
      const contentType = fetched.contentType ?? "";
      const content = contentType.includes("html")
        ? htmlToText(fetched.body)
        : fetched.body;
      if (!content.trim()) {
        throw new Error("url_empty_body");
      }

      const title =
        cfg.title ??
        guessTitle(content, cfg.url) ??
        cfg.url;

      const result = await ingestDocument(this.store, this.embedder, {
        sourceId: source.id,
        officeId: source.officeId,
        externalKey: cfg.url,
        title,
        content,
        url: fetched.finalUrl ?? cfg.url,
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

function guessTitle(content: string, url: string): string | undefined {
  const heading = /^#\s+(.+)$/m.exec(content);
  if (heading?.[1]) return heading[1].trim();
  try {
    return new URL(url).pathname.split("/").filter(Boolean).at(-1);
  } catch {
    return undefined;
  }
}
