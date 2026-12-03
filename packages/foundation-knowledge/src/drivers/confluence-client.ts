import fixtureSpace from "../fixtures/confluence-space.json" with { type: "json" };

export type ConfluencePage = {
  id: string;
  title: string;
  spaceKey: string;
  version: number;
  bodyStorage: string;
  url: string;
};

export type ConfluenceListPagesInput = {
  spaceKey: string;
  pageIds?: string[];
  limit?: number;
};

export interface ConfluenceClient {
  listPages(input: ConfluenceListPagesInput): Promise<ConfluencePage[]>;
}

export type ConfluenceCredentials = {
  baseUrl: string;
  email: string;
  apiToken: string;
};

export type ConfluenceClientMode = "mock" | "live";

type FixtureSpace = {
  spaceKey: string;
  spaceName?: string;
  pages: {
    id: string;
    title: string;
    version: number;
    bodyStorage: string;
    webui: string;
  }[];
};

/** CI / local default — no network, handbook-shaped pages. */
export class MockConfluenceClient implements ConfluenceClient {
  private fixture: FixtureSpace;

  constructor(fixture?: FixtureSpace) {
    this.fixture = fixture ?? (fixtureSpace as FixtureSpace);
  }

  async listPages(input: ConfluenceListPagesInput): Promise<ConfluencePage[]> {
    const spaceKey = input.spaceKey || this.fixture.spaceKey;
    let pages = this.fixture.pages;
    if (input.pageIds && input.pageIds.length > 0) {
      const allow = new Set(input.pageIds);
      pages = pages.filter((p) => allow.has(p.id));
    }
    const limit = input.limit ?? 100;
    const base = "https://mock.atlassian.net/wiki";
    return pages.slice(0, limit).map((p) => ({
      id: p.id,
      title: p.title,
      spaceKey,
      version: p.version,
      bodyStorage: p.bodyStorage,
      url: `${base}${p.webui}`,
    }));
  }
}

type ConfluenceContentResult = {
  id: string;
  title: string;
  version?: { number?: number };
  space?: { key?: string };
  body?: { storage?: { value?: string } };
  _links?: { webui?: string; base?: string };
};

type ConfluenceContentList = {
  results?: ConfluenceContentResult[];
  size?: number;
  _links?: { next?: string };
};

/**
 * Confluence Cloud REST (classic content API) with email + API token basic auth.
 * GET /wiki/rest/api/content?spaceKey=&type=page&expand=body.storage,version,space
 */
export class LiveConfluenceClient implements ConfluenceClient {
  constructor(
    private creds: ConfluenceCredentials,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async listPages(input: ConfluenceListPagesInput): Promise<ConfluencePage[]> {
    const base = normalizeBaseUrl(this.creds.baseUrl);
    const auth = Buffer.from(
      `${this.creds.email}:${this.creds.apiToken}`,
      "utf8",
    ).toString("base64");
    const headers = {
      Authorization: `Basic ${auth}`,
      Accept: "application/json",
    };

    if (input.pageIds && input.pageIds.length > 0) {
      const pages: ConfluencePage[] = [];
      for (const id of input.pageIds) {
        const url = `${base}/wiki/rest/api/content/${encodeURIComponent(id)}?expand=body.storage,version,space`;
        const res = await this.fetchImpl(url, { headers });
        if (!res.ok) {
          throw new Error(`confluence_page_fetch_failed:${res.status}:${id}`);
        }
        const body = (await res.json()) as ConfluenceContentResult;
        pages.push(mapResult(body, input.spaceKey, base));
      }
      return pages;
    }

    const limit = Math.min(input.limit ?? 50, 100);
    const collected: ConfluencePage[] = [];
    let nextUrl: string | null =
      `${base}/wiki/rest/api/content?spaceKey=${encodeURIComponent(input.spaceKey)}&type=page&status=current&expand=body.storage,version,space&limit=${limit}`;

    while (nextUrl) {
      const res = await this.fetchImpl(nextUrl, { headers });
      if (!res.ok) {
        throw new Error(`confluence_space_list_failed:${res.status}`);
      }
      const payload = (await res.json()) as ConfluenceContentList;
      for (const row of payload.results ?? []) {
        collected.push(mapResult(row, input.spaceKey, base));
      }
      const next = payload._links?.next;
      if (!next || (payload.results?.length ?? 0) === 0) {
        nextUrl = null;
      } else if (next.startsWith("http")) {
        nextUrl = next;
      } else {
        nextUrl = `${base}${next.startsWith("/") ? "" : "/"}${next}`;
      }
      if (collected.length >= (input.limit ?? 500)) break;
    }

    return collected.slice(0, input.limit ?? 500);
  }
}

function mapResult(
  row: ConfluenceContentResult,
  fallbackSpace: string,
  base: string,
): ConfluencePage {
  const spaceKey = row.space?.key ?? fallbackSpace;
  const webui = row._links?.webui ?? `/spaces/${spaceKey}/pages/${row.id}`;
  const linkBase = row._links?.base ?? `${base}/wiki`;
  const url = webui.startsWith("http")
    ? webui
    : `${linkBase.replace(/\/$/, "")}${webui.startsWith("/") ? "" : "/"}${webui}`;
  return {
    id: String(row.id),
    title: row.title || `Page ${row.id}`,
    spaceKey,
    version: row.version?.number ?? 1,
    bodyStorage: row.body?.storage?.value ?? "",
    url,
  };
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "").replace(/\/wiki$/i, "");
}

export function resolveConfluenceMode(
  env: NodeJS.ProcessEnv = process.env,
): ConfluenceClientMode {
  const mode = (env.CONFLUENCE_MODE ?? "mock").toLowerCase();
  return mode === "live" ? "live" : "mock";
}

/**
 * Resolve Confluence Cloud credentials from env (Compose) or office-scoped
 * Secrets Manager naming: ai-employee/office/<officeId>/confluence_* keys
 * injected as the same CONFLUENCE_* names.
 */
export function resolveConfluenceCredentials(
  env: NodeJS.ProcessEnv = process.env,
  overrides?: Partial<ConfluenceCredentials>,
): ConfluenceCredentials | null {
  const baseUrl = overrides?.baseUrl ?? env.CONFLUENCE_BASE_URL;
  const email = overrides?.email ?? env.CONFLUENCE_EMAIL;
  const apiToken = overrides?.apiToken ?? env.CONFLUENCE_API_TOKEN;
  if (!baseUrl || !email || !apiToken) return null;
  return {
    baseUrl: normalizeBaseUrl(baseUrl),
    email,
    apiToken,
  };
}

export function createConfluenceClient(opts?: {
  mode?: ConfluenceClientMode;
  credentials?: ConfluenceCredentials | null;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}): ConfluenceClient {
  const env = opts?.env ?? process.env;
  const mode = opts?.mode ?? resolveConfluenceMode(env);
  if (mode === "mock") {
    return new MockConfluenceClient();
  }
  const creds = opts?.credentials ?? resolveConfluenceCredentials(env);
  if (!creds) {
    throw new Error(
      "confluence_live_requires_CONFLUENCE_BASE_URL_EMAIL_API_TOKEN",
    );
  }
  return new LiveConfluenceClient(creds, opts?.fetchImpl);
}
