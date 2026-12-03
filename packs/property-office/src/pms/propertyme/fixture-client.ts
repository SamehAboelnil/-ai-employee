import { randomUUID } from "node:crypto";
import type { PropertyMeApiClient } from "./client.js";
import type {
  PropertyMeCommentRecord,
  PropertyMeCreateCommentInput,
  PropertyMeCreateJobInput,
  PropertyMeCreateTaskInput,
  PropertyMeJobRecord,
  PropertyMeTaskRecord,
  PropertyMeTenancyBalance,
} from "./types.js";

export type PropertyMeFixtureSeed = {
  defaultLotId?: string;
  tasks?: PropertyMeTaskRecord[];
  jobs?: PropertyMeJobRecord[];
  balances?: PropertyMeTenancyBalance[];
  comments?: PropertyMeCommentRecord[];
};

/** Default offline seed — mirrors MockPMS demo rows with PropertyMe-shaped ids. */
export const DEFAULT_PROPERTYME_FIXTURE: PropertyMeFixtureSeed = {
  defaultLotId: "lot_fixture_1",
  tasks: [
    {
      Id: "task_fixture_1",
      Summary: "Fixture enquiry — after-hours leak",
      Description: "PropertyMe fixture task — no network.",
      Status: "Open",
      TaskStatus: "Open",
      CreatedOn: "2026-01-01T00:00:00.000Z",
      ContactReference: "tenant:fixture-1",
      LotId: "lot_fixture_1",
      ContactId: "contact_fixture_1",
    },
  ],
  jobs: [],
  balances: [
    {
      Id: "tenancy:fixture-1",
      LotId: "lot_fixture_1",
      ContactId: "contact_fixture_1",
      ContactReference: "tenant:fixture-1",
      NormalisedMobilePhone: "+61400000001",
      CellPhone: "+61400000001",
      TotalArrears: 850,
      RentArrears: 850,
      DaysInArrears: 14,
      ArrearsDays: 14,
      ExcludeArrearsAutomation: false,
      Notes: "Fixture tenancy balance",
      Label: "Unit 1 / Fixture St",
      Code: "FIX-1",
    },
  ],
  comments: [],
};

/**
 * In-memory PropertyMe API stand-in. Never opens a network socket.
 * Used when `PMS_MODE=fixture`.
 */
export class FixturePropertyMeClient implements PropertyMeApiClient {
  readonly mode = "fixture" as const;
  readonly defaultLotId: string;

  private tasks = new Map<string, PropertyMeTaskRecord>();
  private jobs = new Map<string, PropertyMeJobRecord>();
  private balances = new Map<string, PropertyMeTenancyBalance>();
  private comments: PropertyMeCommentRecord[] = [];

  constructor(seed: PropertyMeFixtureSeed = DEFAULT_PROPERTYME_FIXTURE) {
    this.defaultLotId = seed.defaultLotId ?? "lot_fixture_1";
    for (const task of seed.tasks ?? []) {
      this.tasks.set(task.Id, { ...task });
    }
    for (const job of seed.jobs ?? []) {
      this.jobs.set(job.Id, { ...job });
    }
    for (const balance of seed.balances ?? []) {
      this.balances.set(balance.Id, { ...balance });
    }
    this.comments = (seed.comments ?? []).map((c) => ({ ...c }));
  }

  async createTask(
    input: PropertyMeCreateTaskInput,
  ): Promise<PropertyMeTaskRecord> {
    const record: PropertyMeTaskRecord = {
      Id: `task_${randomUUID()}`,
      Summary: input.Summary,
      Description: input.Description,
      Status: "Open",
      TaskStatus: "Open",
      CreatedOn: new Date().toISOString(),
      LotId: input.LotId ?? this.defaultLotId,
      ContactId: input.ContactId,
    };
    this.tasks.set(record.Id, record);
    return { ...record };
  }

  async getTask(id: string): Promise<PropertyMeTaskRecord | null> {
    const row = this.tasks.get(id);
    return row ? { ...row } : null;
  }

  async createJob(
    input: PropertyMeCreateJobInput,
  ): Promise<PropertyMeJobRecord> {
    const record: PropertyMeJobRecord = {
      Id: `job_${randomUUID()}`,
      Summary: input.Summary,
      Description: input.Description,
      Status: "Open",
      CreatedOn: new Date().toISOString(),
      LotId: input.LotId,
    };
    this.jobs.set(record.Id, record);
    return { ...record };
  }

  async getJob(id: string): Promise<PropertyMeJobRecord | null> {
    const row = this.jobs.get(id);
    return row ? { ...row } : null;
  }

  async createTaskComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord> {
    if (!this.tasks.has(input.parentId)) {
      throw new Error(`propertyme_fixture: unknown task ${input.parentId}`);
    }
    return this.pushComment("task", input);
  }

  async createJobComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord> {
    if (!this.jobs.has(input.parentId)) {
      throw new Error(`propertyme_fixture: unknown job ${input.parentId}`);
    }
    return this.pushComment("job", input);
  }

  async createLotComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord> {
    return this.pushComment("lot", input);
  }

  async getTenancyBalance(
    id: string,
  ): Promise<PropertyMeTenancyBalance | null> {
    const row = this.balances.get(id);
    return row ? { ...row } : null;
  }

  /** Test helper */
  listComments(): PropertyMeCommentRecord[] {
    return this.comments.map((c) => ({ ...c }));
  }

  /** Test helper — seed or replace a balance row. */
  upsertBalance(balance: PropertyMeTenancyBalance): void {
    this.balances.set(balance.Id, { ...balance });
  }

  private pushComment(
    kind: PropertyMeCommentRecord["ParentKind"],
    input: PropertyMeCreateCommentInput,
  ): PropertyMeCommentRecord {
    const record: PropertyMeCommentRecord = {
      Id: `comment_${randomUUID()}`,
      ParentId: input.parentId,
      ParentKind: kind,
      Comment: input.comment,
      CreatedOn: new Date().toISOString(),
    };
    this.comments.push(record);
    return { ...record };
  }
}

export function createFixturePropertyMeClient(
  seed?: PropertyMeFixtureSeed,
): FixturePropertyMeClient {
  return new FixturePropertyMeClient(seed);
}
