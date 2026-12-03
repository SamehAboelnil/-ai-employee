import type { PropertyMeApiClient } from "./client.js";
import {
  normalizeBaseUrl,
  type PropertyMeCredentials,
} from "./credentials.js";
import type {
  PropertyMeCommentRecord,
  PropertyMeCreateCommentInput,
  PropertyMeCreateJobInput,
  PropertyMeCreateTaskInput,
  PropertyMeJobRecord,
  PropertyMeTaskRecord,
  PropertyMeTenancyBalance,
} from "./types.js";

type TokenCache = {
  accessToken: string;
  expiresAtMs: number;
};

/**
 * Live PropertyMe REST client (OAuth bearer).
 * Scaffold only — requires Sameh-supplied client credentials; CI never selects this mode.
 */
export class LivePropertyMeClient implements PropertyMeApiClient {
  readonly mode = "live" as const;
  private token: TokenCache | null = null;

  constructor(
    private creds: PropertyMeCredentials,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async createTask(
    input: PropertyMeCreateTaskInput,
  ): Promise<PropertyMeTaskRecord> {
    const body = await this.requestJson<{
      TaskId?: string;
      IsSuccessful?: boolean;
    }>("POST", "/v1/tasks", input);
    const id = body.TaskId;
    if (!id) throw new Error("propertyme_create_task_missing_id");
    const task = await this.getTask(id);
    if (task) return task;
    return {
      Id: id,
      Summary: input.Summary,
      Description: input.Description,
      Status: "Open",
      TaskStatus: "Open",
      CreatedOn: new Date().toISOString(),
      LotId: input.LotId,
      ContactId: input.ContactId,
    };
  }

  async getTask(id: string): Promise<PropertyMeTaskRecord | null> {
    const res = await this.requestRaw(
      "GET",
      `/v1/tasks/${encodeURIComponent(id)}`,
    );
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) {
      throw new Error(`propertyme_get_task_failed:${res.status}:${id}`);
    }
    const row = (await res.json()) as PropertyMeTaskRecord;
    return row?.Id ? row : { ...row, Id: id };
  }

  async createJob(
    input: PropertyMeCreateJobInput,
  ): Promise<PropertyMeJobRecord> {
    const body = await this.requestJson<{
      JobTaskId?: string;
      IsSuccessful?: boolean;
    }>("POST", "/v1/jobtasks", input);
    const id = body.JobTaskId;
    if (!id) throw new Error("propertyme_create_job_missing_id");
    const job = await this.getJob(id);
    if (job) return job;
    return {
      Id: id,
      Summary: input.Summary,
      Description: input.Description,
      Status: "Open",
      CreatedOn: new Date().toISOString(),
      LotId: input.LotId,
    };
  }

  async getJob(id: string): Promise<PropertyMeJobRecord | null> {
    const res = await this.requestRaw(
      "GET",
      `/v1/jobtasks/${encodeURIComponent(id)}`,
    );
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) {
      throw new Error(`propertyme_get_job_failed:${res.status}:${id}`);
    }
    const row = (await res.json()) as PropertyMeJobRecord;
    return row?.Id ? row : { ...row, Id: id };
  }

  async createTaskComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord> {
    await this.requestJson("POST", `/v1/tasks/${encodeURIComponent(input.parentId)}/comments`, {
      Id: input.parentId,
      Comment: input.comment,
    });
    return {
      Id: `task-comment:${input.parentId}:${Date.now()}`,
      ParentId: input.parentId,
      ParentKind: "task",
      Comment: input.comment,
      CreatedOn: new Date().toISOString(),
    };
  }

  async createJobComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord> {
    await this.requestJson(
      "POST",
      `/v1/jobtasks/${encodeURIComponent(input.parentId)}/comments`,
      {
        Id: input.parentId,
        Comment: input.comment,
      },
    );
    return {
      Id: `job-comment:${input.parentId}:${Date.now()}`,
      ParentId: input.parentId,
      ParentKind: "job",
      Comment: input.comment,
      CreatedOn: new Date().toISOString(),
    };
  }

  async createLotComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord> {
    await this.requestJson(
      "POST",
      `/v1/lots/${encodeURIComponent(input.parentId)}/comments`,
      {
        Id: input.parentId,
        Comment: input.comment,
      },
    );
    return {
      Id: `lot-comment:${input.parentId}:${Date.now()}`,
      ParentId: input.parentId,
      ParentKind: "lot",
      Comment: input.comment,
      CreatedOn: new Date().toISOString(),
    };
  }

  async getTenancyBalance(
    id: string,
  ): Promise<PropertyMeTenancyBalance | null> {
    const res = await this.requestRaw(
      "GET",
      `/v1/tenancies/balances/${encodeURIComponent(id)}`,
    );
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) {
      throw new Error(`propertyme_get_balance_failed:${res.status}:${id}`);
    }
    const row = (await res.json()) as PropertyMeTenancyBalance;
    return row?.Id ? row : { ...row, Id: id };
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const res = await this.requestRaw(method, path, body);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `propertyme_http_${method.toLowerCase()}_failed:${res.status}:${path}:${text.slice(0, 200)}`,
      );
    }
    if (res.status === 204) return {} as T;
    return (await res.json()) as T;
  }

  private async requestRaw(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Response> {
    const token = await this.ensureAccessToken();
    const base = normalizeBaseUrl(this.creds.baseUrl);
    const url = `${base}${path.startsWith("/") ? path : `/${path}`}`;
    return this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  private async ensureAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.token && this.token.expiresAtMs > now + 30_000) {
      return this.token.accessToken;
    }
    if (this.creds.accessToken && !this.creds.refreshToken) {
      this.token = {
        accessToken: this.creds.accessToken,
        expiresAtMs: now + 55 * 60_000,
      };
      return this.creds.accessToken;
    }

    const form = new URLSearchParams();
    form.set("client_id", this.creds.clientId);
    form.set("client_secret", this.creds.clientSecret);
    form.set("scope", this.creds.scope);
    if (this.creds.refreshToken) {
      form.set("grant_type", "refresh_token");
      form.set("refresh_token", this.creds.refreshToken);
    } else if (this.creds.accessToken) {
      // Fall through: treat static access token as already issued.
      this.token = {
        accessToken: this.creds.accessToken,
        expiresAtMs: now + 55 * 60_000,
      };
      return this.creds.accessToken;
    } else {
      throw new Error("propertyme_missing_refresh_or_access_token");
    }

    const res = await this.fetchImpl(this.creds.tokenUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    });
    if (!res.ok) {
      throw new Error(`propertyme_token_failed:${res.status}`);
    }
    const payload = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!payload.access_token) {
      throw new Error("propertyme_token_missing_access_token");
    }
    const ttlSec = payload.expires_in ?? 3600;
    this.token = {
      accessToken: payload.access_token,
      expiresAtMs: now + ttlSec * 1000,
    };
    return payload.access_token;
  }
}

export function createLivePropertyMeClient(
  creds: PropertyMeCredentials,
  fetchImpl?: typeof fetch,
): LivePropertyMeClient {
  return new LivePropertyMeClient(creds, fetchImpl);
}
