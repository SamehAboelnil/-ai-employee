import { createSign } from "node:crypto";
import fixtureFolder from "../fixtures/google-drive-folder.json" with {
  type: "json",
};

export type GoogleDriveFile = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  webViewLink: string;
  /** Plain-text body ready for chunk/embed. */
  content: string;
};

export type GoogleDriveListFilesInput = {
  folderId: string;
  fileIds?: string[];
  limit?: number;
  /** Optional mime-type allowlist (defaults to text-ish + Google Docs). */
  mimeTypes?: string[];
};

export interface GoogleDriveClient {
  listFiles(input: GoogleDriveListFilesInput): Promise<GoogleDriveFile[]>;
}

export type GoogleDriveAuthMode = "service_account" | "oauth";

export type GoogleDriveServiceAccountCredentials = {
  authMode: "service_account";
  clientEmail: string;
  privateKey: string;
};

export type GoogleDriveOAuthCredentials = {
  authMode: "oauth";
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export type GoogleDriveCredentials =
  | GoogleDriveServiceAccountCredentials
  | GoogleDriveOAuthCredentials;

export type GoogleDriveClientMode = "mock" | "live";

const DEFAULT_MIME_TYPES = [
  "application/vnd.google-apps.document",
  "text/plain",
  "text/markdown",
  "text/html",
  "application/json",
];

const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const DRIVE_API = "https://www.googleapis.com/drive/v3";

type FixtureFolder = {
  folderId: string;
  folderName?: string;
  files: {
    id: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    webViewLink: string;
    content: string;
  }[];
};

/** CI / local default — no network, handbook-shaped Drive folder. */
export class MockGoogleDriveClient implements GoogleDriveClient {
  private fixture: FixtureFolder;

  constructor(fixture?: FixtureFolder) {
    this.fixture = fixture ?? (fixtureFolder as FixtureFolder);
  }

  async listFiles(input: GoogleDriveListFilesInput): Promise<GoogleDriveFile[]> {
    let files = this.fixture.files;
    if (input.fileIds && input.fileIds.length > 0) {
      const allow = new Set(input.fileIds);
      files = files.filter((f) => allow.has(f.id));
    }
    const mimeAllow = new Set(input.mimeTypes ?? DEFAULT_MIME_TYPES);
    files = files.filter((f) => mimeAllow.has(f.mimeType));
    const limit = input.limit ?? 100;
    return files.slice(0, limit).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      modifiedTime: f.modifiedTime,
      webViewLink: f.webViewLink,
      content: f.content,
    }));
  }
}

type DriveListResponse = {
  files?: {
    id?: string;
    name?: string;
    mimeType?: string;
    modifiedTime?: string;
    webViewLink?: string;
  }[];
  nextPageToken?: string;
};

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

/**
 * Google Drive v3 client.
 * Auth: service-account JWT (preferred for server sync) or OAuth refresh token.
 */
export class LiveGoogleDriveClient implements GoogleDriveClient {
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;

  constructor(
    private creds: GoogleDriveCredentials,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async listFiles(input: GoogleDriveListFilesInput): Promise<GoogleDriveFile[]> {
    const token = await this.getAccessToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    const mimeAllow = input.mimeTypes ?? DEFAULT_MIME_TYPES;
    const limit = Math.min(input.limit ?? 100, 200);

    if (input.fileIds && input.fileIds.length > 0) {
      const out: GoogleDriveFile[] = [];
      for (const id of input.fileIds) {
        const meta = await this.fetchFileMeta(id, headers);
        if (!mimeAllow.includes(meta.mimeType)) continue;
        const content = await this.fetchFileContent(meta, headers);
        if (!content.trim()) continue;
        out.push({ ...meta, content });
      }
      return out.slice(0, limit);
    }

    const collected: GoogleDriveFile[] = [];
    let pageToken: string | undefined;
    const mimeQuery = mimeAllow
      .map((m) => `mimeType='${m.replace(/'/g, "\\'")}'`)
      .join(" or ");
    const q = `'${input.folderId.replace(/'/g, "\\'")}' in parents and trashed=false and (${mimeQuery})`;

    while (collected.length < limit) {
      const params = new URLSearchParams({
        q,
        pageSize: String(Math.min(100, limit - collected.length)),
        fields:
          "nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink)",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);

      const res = await this.fetchImpl(`${DRIVE_API}/files?${params}`, {
        headers,
      });
      if (!res.ok) {
        throw new Error(`google_drive_list_failed:${res.status}`);
      }
      const payload = (await res.json()) as DriveListResponse;
      for (const row of payload.files ?? []) {
        if (!row.id) continue;
        const meta = {
          id: String(row.id),
          name: row.name || `File ${row.id}`,
          mimeType: row.mimeType || "text/plain",
          modifiedTime: row.modifiedTime || new Date().toISOString(),
          webViewLink:
            row.webViewLink ||
            `https://drive.google.com/file/d/${row.id}/view`,
        };
        const content = await this.fetchFileContent(meta, headers);
        if (!content.trim()) continue;
        collected.push({ ...meta, content });
        if (collected.length >= limit) break;
      }
      pageToken = payload.nextPageToken;
      if (!pageToken || (payload.files?.length ?? 0) === 0) break;
    }

    return collected.slice(0, limit);
  }

  private async fetchFileMeta(
    id: string,
    headers: Record<string, string>,
  ): Promise<Omit<GoogleDriveFile, "content">> {
    const params = new URLSearchParams({
      fields: "id,name,mimeType,modifiedTime,webViewLink",
      supportsAllDrives: "true",
    });
    const res = await this.fetchImpl(
      `${DRIVE_API}/files/${encodeURIComponent(id)}?${params}`,
      { headers },
    );
    if (!res.ok) {
      throw new Error(`google_drive_file_meta_failed:${res.status}:${id}`);
    }
    const row = (await res.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      modifiedTime?: string;
      webViewLink?: string;
    };
    return {
      id: String(row.id ?? id),
      name: row.name || `File ${id}`,
      mimeType: row.mimeType || "text/plain",
      modifiedTime: row.modifiedTime || new Date().toISOString(),
      webViewLink:
        row.webViewLink || `https://drive.google.com/file/d/${id}/view`,
    };
  }

  private async fetchFileContent(
    meta: Omit<GoogleDriveFile, "content">,
    headers: Record<string, string>,
  ): Promise<string> {
    if (meta.mimeType === GOOGLE_DOC_MIME) {
      const url = `${DRIVE_API}/files/${encodeURIComponent(meta.id)}/export?mimeType=${encodeURIComponent("text/plain")}`;
      const res = await this.fetchImpl(url, { headers });
      if (!res.ok) {
        throw new Error(
          `google_drive_export_failed:${res.status}:${meta.id}`,
        );
      }
      return await res.text();
    }

    const url = `${DRIVE_API}/files/${encodeURIComponent(meta.id)}?alt=media&supportsAllDrives=true`;
    const res = await this.fetchImpl(url, { headers });
    if (!res.ok) {
      throw new Error(
        `google_drive_download_failed:${res.status}:${meta.id}`,
      );
    }
    return await res.text();
  }

  private async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.accessToken && now < this.accessTokenExpiresAt - 30_000) {
      return this.accessToken;
    }
    if (this.creds.authMode === "service_account") {
      return this.fetchServiceAccountToken(this.creds);
    }
    return this.fetchOAuthRefreshToken(this.creds);
  }

  private async fetchServiceAccountToken(
    creds: GoogleDriveServiceAccountCredentials,
  ): Promise<string> {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlJson({ alg: "RS256", typ: "JWT" });
    const claim = base64UrlJson({
      iss: creds.clientEmail,
      scope: DRIVE_SCOPE,
      aud: TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    });
    const unsigned = `${header}.${claim}`;
    const signer = createSign("RSA-SHA256");
    signer.update(unsigned);
    signer.end();
    const signature = signer
      .sign(normalizePrivateKey(creds.privateKey))
      .toString("base64url");
    const assertion = `${unsigned}.${signature}`;

    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    });
    const res = await this.fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    const payload = (await res.json()) as TokenResponse;
    if (!res.ok || !payload.access_token) {
      throw new Error(
        `google_drive_sa_token_failed:${res.status}:${payload.error ?? "unknown"}`,
      );
    }
    this.accessToken = payload.access_token;
    this.accessTokenExpiresAt =
      Date.now() + (payload.expires_in ?? 3600) * 1000;
    return this.accessToken;
  }

  private async fetchOAuthRefreshToken(
    creds: GoogleDriveOAuthCredentials,
  ): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
    });
    const res = await this.fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    const payload = (await res.json()) as TokenResponse;
    if (!res.ok || !payload.access_token) {
      throw new Error(
        `google_drive_oauth_token_failed:${res.status}:${payload.error ?? "unknown"}`,
      );
    }
    this.accessToken = payload.access_token;
    this.accessTokenExpiresAt =
      Date.now() + (payload.expires_in ?? 3600) * 1000;
    return this.accessToken;
  }
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/** Accept PEM with literal `\n` from .env. */
export function normalizePrivateKey(key: string): string {
  return key.includes("\\n") ? key.replace(/\\n/g, "\n") : key;
}

export function resolveGoogleDriveMode(
  env: NodeJS.ProcessEnv = process.env,
): GoogleDriveClientMode {
  const mode = (env.GOOGLE_DRIVE_MODE ?? "mock").toLowerCase();
  return mode === "live" ? "live" : "mock";
}

export function resolveGoogleDriveAuthMode(
  env: NodeJS.ProcessEnv = process.env,
): GoogleDriveAuthMode {
  const mode = (env.GOOGLE_DRIVE_AUTH ?? "service_account").toLowerCase();
  return mode === "oauth" ? "oauth" : "service_account";
}

/**
 * Resolve Drive credentials from env.
 * Prefer service-account for server sync; OAuth refresh token is documented
 * for interactive / shared-drive cases.
 *
 * Staging injects the same names from
 * `ai-employee/office/<officeId>/google_drive`.
 */
export function resolveGoogleDriveCredentials(
  env: NodeJS.ProcessEnv = process.env,
): GoogleDriveCredentials | null {
  const authMode = resolveGoogleDriveAuthMode(env);
  if (authMode === "oauth") {
    const clientId = env.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET;
    const refreshToken = env.GOOGLE_OAUTH_REFRESH_TOKEN;
    if (!clientId || !clientSecret || !refreshToken) return null;
    return {
      authMode: "oauth",
      clientId,
      clientSecret,
      refreshToken,
    };
  }

  const jsonRaw = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (jsonRaw) {
    try {
      const parsed = JSON.parse(jsonRaw) as {
        client_email?: string;
        private_key?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        return {
          authMode: "service_account",
          clientEmail: parsed.client_email,
          privateKey: normalizePrivateKey(parsed.private_key),
        };
      }
    } catch {
      throw new Error("google_drive_invalid_GOOGLE_SERVICE_ACCOUNT_JSON");
    }
  }

  const clientEmail = env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const privateKey = env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!clientEmail || !privateKey) return null;
  return {
    authMode: "service_account",
    clientEmail,
    privateKey: normalizePrivateKey(privateKey),
  };
}

export function createGoogleDriveClient(opts?: {
  mode?: GoogleDriveClientMode;
  credentials?: GoogleDriveCredentials | null;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}): GoogleDriveClient {
  const env = opts?.env ?? process.env;
  const mode = opts?.mode ?? resolveGoogleDriveMode(env);
  if (mode === "mock") {
    return new MockGoogleDriveClient();
  }
  const creds = opts?.credentials ?? resolveGoogleDriveCredentials(env);
  if (!creds) {
    throw new Error(
      "google_drive_live_requires_service_account_or_oauth_credentials",
    );
  }
  return new LiveGoogleDriveClient(creds, opts?.fetchImpl);
}
