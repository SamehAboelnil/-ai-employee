import type {
  KnowledgeSourceType,
  SyncReport,
} from "@ai-employee/foundation-contracts";
import type { Embedder } from "./embedder.js";
import { createEmbedder } from "./embedder.js";
import {
  ConfluenceSourceDriver,
} from "./drivers/confluence.js";
import {
  createConfluenceClient,
  type ConfluenceClient,
} from "./drivers/confluence-client.js";
import {
  GoogleDriveSourceDriver,
} from "./drivers/google-drive.js";
import {
  createGoogleDriveClient,
  type GoogleDriveClient,
} from "./drivers/google-drive-client.js";
import { UploadSourceDriver } from "./drivers/upload.js";
import { UrlSourceDriver, type UrlFetcher } from "./drivers/url.js";
import type { KnowledgeSourceDriver } from "./retriever.js";
import {
  MemoryKnowledgeStore,
  type KnowledgeSourceRow,
  type KnowledgeStore,
} from "./store.js";
import { PostgresKnowledgeStore } from "./pg-store.js";

export type SourceHealth = {
  id: string;
  officeId: string;
  type: KnowledgeSourceType;
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
  documents: number;
  chunks: number;
  config: Record<string, unknown>;
};

export type KnowledgeSourceRegistryOptions = {
  store?: KnowledgeStore;
  embedder?: Embedder;
  urlFetcher?: UrlFetcher;
  confluenceClient?: ConfluenceClient;
  googleDriveClient?: GoogleDriveClient;
  /** Register built-in upload + url + confluence + google_drive drivers (default true). */
  registerDefaults?: boolean;
};

/**
 * KnowledgeSource registry — binds drivers and runs sync for an office.
 */
export class KnowledgeSourceRegistry {
  private drivers = new Map<string, KnowledgeSourceDriver>();
  readonly store: KnowledgeStore;
  readonly embedder: Embedder;

  constructor(opts: KnowledgeSourceRegistryOptions = {}) {
    this.store = opts.store ?? new MemoryKnowledgeStore();
    this.embedder = opts.embedder ?? createEmbedder();
    if (opts.registerDefaults !== false) {
      this.registerDriver(new UploadSourceDriver(this.store, this.embedder));
      this.registerDriver(
        new UrlSourceDriver(this.store, this.embedder, opts.urlFetcher),
      );
      this.registerDriver(
        new ConfluenceSourceDriver(
          this.store,
          this.embedder,
          opts.confluenceClient ?? createConfluenceClient(),
        ),
      );
      this.registerDriver(
        new GoogleDriveSourceDriver(
          this.store,
          this.embedder,
          opts.googleDriveClient ?? createGoogleDriveClient(),
        ),
      );
    }
  }

  registerDriver(driver: KnowledgeSourceDriver): void {
    this.drivers.set(driver.type, driver);
  }

  getDriver(type: string): KnowledgeSourceDriver | undefined {
    return this.drivers.get(type);
  }

  listDriverTypes(): string[] {
    return [...this.drivers.keys()];
  }

  async registerSource(input: {
    officeId: string;
    type: KnowledgeSourceType;
    config?: Record<string, unknown>;
  }): Promise<KnowledgeSourceRow> {
    if (!this.drivers.has(input.type)) {
      throw new Error(`unsupported_knowledge_source_type:${input.type}`);
    }
    return this.store.createSource({
      officeId: input.officeId,
      type: input.type,
      configJson: input.config ?? {},
    });
  }

  async sync(sourceId: string): Promise<SyncReport> {
    const source = await this.store.getSource(sourceId);
    if (!source) {
      return {
        sourceId,
        documents: 0,
        chunks: 0,
        status: "failed",
        error: "source_not_found",
        syncedAt: new Date().toISOString(),
      };
    }
    const driver = this.drivers.get(source.type);
    if (!driver) {
      return {
        sourceId,
        documents: 0,
        chunks: 0,
        status: "failed",
        error: `no_driver:${source.type}`,
        syncedAt: new Date().toISOString(),
      };
    }

    await this.store.updateSourceStatus(sourceId, {
      status: "syncing",
      lastError: null,
    });

    return driver.sync(sourceId);
  }

  async syncForOffice(
    officeId: string,
    sourceId: string,
  ): Promise<SyncReport> {
    const source = await this.store.getSourceForOffice(officeId, sourceId);
    if (!source) {
      return {
        sourceId,
        documents: 0,
        chunks: 0,
        status: "failed",
        error: "source_not_found",
        syncedAt: new Date().toISOString(),
      };
    }
    return this.sync(sourceId);
  }

  async getHealth(
    officeId: string,
    sourceId: string,
  ): Promise<SourceHealth | null> {
    const source = await this.store.getSourceForOffice(officeId, sourceId);
    if (!source) return null;
    const [documents, chunks] = await Promise.all([
      this.store.countDocumentsForSource(sourceId),
      this.store.countChunksForSource(sourceId),
    ]);
    return {
      id: source.id,
      officeId: source.officeId,
      type: source.type,
      status: source.status,
      lastSyncAt: source.lastSyncAt,
      lastError: source.lastError,
      documents,
      chunks,
      config: redactConfig(source.configJson),
    };
  }
}

function redactConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  if (typeof out.content === "string") {
    out.contentPreview = out.content.slice(0, 120);
    out.contentBytes = out.content.length;
    delete out.content;
  }
  for (const key of [
    "apiToken",
    "token",
    "password",
    "secret",
    "privateKey",
    "clientSecret",
    "refreshToken",
    "CONFLUENCE_API_TOKEN",
    "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY",
    "GOOGLE_SERVICE_ACCOUNT_JSON",
    "GOOGLE_OAUTH_CLIENT_SECRET",
    "GOOGLE_OAUTH_REFRESH_TOKEN",
  ]) {
    if (key in out) delete out[key];
  }
  return out;
}

export type CreateRegistryMode = "memory" | "postgres";

export function createKnowledgeRegistry(opts?: {
  mode?: CreateRegistryMode;
  databaseUrl?: string;
  embedder?: Embedder;
  urlFetcher?: UrlFetcher;
  confluenceClient?: ConfluenceClient;
  googleDriveClient?: GoogleDriveClient;
}): KnowledgeSourceRegistry {
  const mode =
    opts?.mode ??
    (process.env.KB_STORE as CreateRegistryMode | undefined) ??
    "memory";

  if (mode === "postgres") {
    return new KnowledgeSourceRegistry({
      store: PostgresKnowledgeStore.fromEnv(opts?.databaseUrl),
      embedder: opts?.embedder,
      urlFetcher: opts?.urlFetcher,
      confluenceClient: opts?.confluenceClient,
      googleDriveClient: opts?.googleDriveClient,
    });
  }

  return new KnowledgeSourceRegistry({
    store: new MemoryKnowledgeStore(),
    embedder: opts?.embedder,
    urlFetcher: opts?.urlFetcher,
    confluenceClient: opts?.confluenceClient,
    googleDriveClient: opts?.googleDriveClient,
  });
}
