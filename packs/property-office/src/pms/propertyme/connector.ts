import type { PropertyMeApiClient } from "./client.js";
import { lotIdFromCustomerRef, mapBalanceToPms, mapCommentToNote, mapJobToEnquiry, mapTaskToEnquiry } from "./map.js";
import type { PmsConnector } from "../connector.js";
import type {
  CreatePmsEnquiryInput,
  CreatePmsNoteInput,
  PmsBalance,
  PmsEnquiry,
  PmsNote,
} from "../types.js";

export type PropertyMeConnectorOptions = {
  officeId: string;
  /** Fallback LotId for job/task creates (PROPERTYME_DEFAULT_LOT_ID). */
  defaultLotId?: string;
};

type EnquiryKind = "task" | "job";

/**
 * PropertyMe adapter behind pack-local {@link PmsConnector}.
 *
 * Enquiry → PropertyMe task (general) or jobtask (maintenance) — assumption.
 * Notes → task/job comments. Balance → GET /v1/tenancies/balances/{id}.
 * Hardship stop → local overlay (+ optional lot comment); no confirmed write API.
 */
export class PropertyMePmsConnector implements PmsConnector {
  private enquiryKind = new Map<string, EnquiryKind>();
  private enquiryMeta = new Map<
    string,
    Pick<PmsEnquiry, "intent" | "channel" | "customerRef" | "officeId">
  >();
  private enquiryByDedupe = new Map<string, string>();
  private noteByDedupe = new Map<string, string>();
  private noteCache = new Map<string, PmsNote>();
  private hardshipStops = new Map<string, boolean>();
  private lotByTenancy = new Map<string, string>();

  constructor(
    private client: PropertyMeApiClient,
    private options: PropertyMeConnectorOptions,
  ) {}

  get apiMode(): "fixture" | "live" {
    return this.client.mode;
  }

  async readEnquiry(enquiryId: string): Promise<PmsEnquiry | null> {
    const kind = this.enquiryKind.get(enquiryId);
    const meta = this.enquiryMeta.get(enquiryId);
    const officeId = meta?.officeId ?? this.options.officeId;

    if (kind === "job" || (!kind && enquiryId.startsWith("job_"))) {
      const job = await this.client.getJob(enquiryId);
      if (!job) return null;
      this.enquiryKind.set(enquiryId, "job");
      return mapJobToEnquiry(job, officeId, meta);
    }

    const task = await this.client.getTask(enquiryId);
    if (task) {
      this.enquiryKind.set(enquiryId, "task");
      return mapTaskToEnquiry(task, officeId, meta);
    }

    const job = await this.client.getJob(enquiryId);
    if (job) {
      this.enquiryKind.set(enquiryId, "job");
      return mapJobToEnquiry(job, officeId, meta);
    }
    return null;
  }

  async createEnquiry(input: CreatePmsEnquiryInput): Promise<PmsEnquiry> {
    if (input.dedupeKey) {
      const existingId = this.enquiryByDedupe.get(input.dedupeKey);
      if (existingId) {
        const existing = await this.readEnquiry(existingId);
        if (existing) return existing;
      }
    }

    const officeId = input.officeId || this.options.officeId;
    const lotId =
      lotIdFromCustomerRef(input.customerRef) ?? this.options.defaultLotId;
    const meta = {
      intent: input.intent,
      channel: input.channel,
      customerRef: input.customerRef,
      officeId,
    };

    if (input.intent === "maintenance") {
      if (!lotId) {
        throw new Error(
          "propertyme_create_enquiry_maintenance_requires_lot_id (set PROPERTYME_DEFAULT_LOT_ID or customerRef=lot:<id>)",
        );
      }
      const job = await this.client.createJob({
        LotId: lotId,
        Summary: input.subject,
        Description: input.body,
        // Assumption: tenant-reported maintenance with tenant access.
        ReportedContactType: "Tenant",
        Access: "Tenant",
      });
      this.enquiryKind.set(job.Id, "job");
      this.enquiryMeta.set(job.Id, meta);
      if (input.dedupeKey) this.enquiryByDedupe.set(input.dedupeKey, job.Id);
      return mapJobToEnquiry(job, officeId, meta);
    }

    const task = await this.client.createTask({
      Summary: input.subject,
      Description: input.body,
      LotId: lotId,
    });
    this.enquiryKind.set(task.Id, "task");
    this.enquiryMeta.set(task.Id, meta);
    if (input.dedupeKey) this.enquiryByDedupe.set(input.dedupeKey, task.Id);
    return mapTaskToEnquiry(task, officeId, meta);
  }

  async createNote(input: CreatePmsNoteInput): Promise<PmsNote> {
    if (input.dedupeKey) {
      const existingId = this.noteByDedupe.get(input.dedupeKey);
      if (existingId) {
        const cached = this.noteCache.get(existingId);
        if (cached) return { ...cached };
      }
    }

    const kind =
      this.enquiryKind.get(input.enquiryId) ??
      (input.enquiryId.startsWith("job_") ? "job" : "task");

    const comment =
      kind === "job"
        ? await this.client.createJobComment({
            parentId: input.enquiryId,
            comment: formatNoteBody(input),
          })
        : await this.client.createTaskComment({
            parentId: input.enquiryId,
            comment: formatNoteBody(input),
          });

    const note = mapCommentToNote(comment, {
      kind: input.kind ?? "general",
      estimatedSpendAud: input.estimatedSpendAud,
    });
    this.noteCache.set(note.id, note);
    if (input.dedupeKey) this.noteByDedupe.set(input.dedupeKey, note.id);
    this.enquiryKind.set(input.enquiryId, kind);
    return { ...note };
  }

  async readBalance(tenancyRef: string): Promise<PmsBalance | null> {
    const row = await this.client.getTenancyBalance(tenancyRef);
    if (!row) return null;
    if (row.LotId) this.lotByTenancy.set(tenancyRef, row.LotId);
    const overlay = this.hardshipStops.get(tenancyRef);
    return mapBalanceToPms(row, this.options.officeId, overlay);
  }

  async setHardshipStop(
    tenancyRef: string,
    stopped: boolean,
  ): Promise<PmsBalance> {
    const existing = await this.readBalance(tenancyRef);
    if (!existing) {
      throw new Error(`propertyme: unknown tenancy ${tenancyRef}`);
    }

    this.hardshipStops.set(tenancyRef, stopped);

    // Assumption: no first-class hardship write API — leave a lot comment when
    // we know the LotId so humans see the stop in PropertyMe.
    const lotId = this.lotByTenancy.get(tenancyRef);
    if (lotId) {
      await this.client.createLotComment({
        parentId: lotId,
        comment: stopped
          ? `[ai-employee] hardship/dispute stop ON for ${tenancyRef}`
          : `[ai-employee] hardship/dispute stop OFF for ${tenancyRef}`,
      });
    }

    return {
      ...existing,
      hardshipStop: stopped,
      asOf: new Date().toISOString(),
    };
  }
}

function formatNoteBody(input: CreatePmsNoteInput): string {
  const parts = [input.body];
  if (input.kind) parts.push(`[kind:${input.kind}]`);
  if (input.estimatedSpendAud !== undefined) {
    parts.push(`[estimatedSpendAud:${input.estimatedSpendAud}]`);
  }
  return parts.join(" ");
}

export function createPropertyMePmsConnector(
  client: PropertyMeApiClient,
  options: PropertyMeConnectorOptions,
): PropertyMePmsConnector {
  return new PropertyMePmsConnector(client, options);
}
