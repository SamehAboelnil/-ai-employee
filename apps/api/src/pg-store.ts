import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  activityEvents,
  cases,
  channelBindings,
  costMeters,
  createDb,
  employees,
  ensureDemoOfficeSeed,
  enqueueOutbox,
  internalTasks,
  knowledgeChunks,
  knowledgeDocuments,
  knowledgeSources,
  messages,
  officeWorkflows,
  offices,
  policyDrafts,
  type Db,
} from "@ai-employee/foundation-db";
import type {
  CreateOfficeWorkflow,
  OfficeWorkflow,
  PolicyDraft,
  UpdateOfficeWorkflow,
  WorkflowStep,
} from "@ai-employee/foundation-contracts";
import {
  OfficeWorkflowSchema,
  WorkflowGuardrailsSchema,
  WorkflowStepSchema,
  WorkflowTriggerSchema,
} from "@ai-employee/foundation-contracts";
import type {
  CaseRow,
  DemoOffice,
  EmptyRetrievePolicy,
  EmployeeConfig,
  InternalTaskRow,
  KbSourceState,
  MessageRow,
  RuntimeStore,
} from "./store-types.js";
import {
  defaultEmployee,
  defaultKb,
  demoIdsFromEnv,
} from "./store-types.js";
import { demoWorkflowCreates, materializeWorkflow } from "./workflow-seed.js";

function parseWorkflowSteps(value: unknown): WorkflowStep[] {
  if (!Array.isArray(value)) {
    throw new Error("office_workflow_steps_invalid");
  }
  return value.map((step) => WorkflowStepSchema.parse(step));
}

type OfficePolicyJson = {
  emptyRetrievePolicy?: EmptyRetrievePolicy;
  [key: string]: unknown;
};

function asOfficePolicy(value: unknown): OfficePolicyJson {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as OfficePolicyJson;
  }
  return {};
}

type MetaJson = {
  lastInbound?: string;
  [key: string]: unknown;
};

function asMeta(value: unknown): MetaJson {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as MetaJson;
  }
  return {};
}

function mapCase(row: typeof cases.$inferSelect): CaseRow {
  const meta = asMeta(row.metaJson);
  return {
    id: row.id,
    officeId: row.officeId,
    channel: row.channel,
    customerRef: row.customerRef,
    takenOverBy: row.takenOverBy,
    disclosureShownAt: row.disclosureShownAt?.toISOString() ?? null,
    lastInbound:
      typeof meta.lastInbound === "string" ? meta.lastInbound : undefined,
  };
}

function mapMessage(row: typeof messages.$inferSelect): MessageRow {
  return {
    id: row.id,
    caseId: row.caseId,
    officeId: row.officeId,
    direction: row.direction as MessageRow["direction"],
    channel: row.channel,
    body: row.bodyS3OrText,
    actor: row.actor,
    provider: row.provider ?? undefined,
    providerMessageId: row.providerMessageId ?? undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapTask(row: typeof internalTasks.$inferSelect): InternalTaskRow {
  return {
    id: row.id,
    officeId: row.officeId,
    caseId: row.caseId ?? undefined,
    title: row.title,
    status: row.status === "done" ? "done" : "open",
    createdAt: row.createdAt.toISOString(),
  };
}

function asEmployeeStatus(value: string): EmployeeConfig["status"] {
  if (value === "paused" || value === "needs_sync" || value === "on_duty") {
    return value;
  }
  return "on_duty";
}

/**
 * Postgres-backed Case/Session + employee/channel state.
 * Fixture KB chrome stays local on `kb` (knowledge_* tables owned by KB lane).
 */
export class PostgresRuntimeStore implements RuntimeStore {
  readonly mode = "postgres" as const;
  demo: DemoOffice;
  employee: EmployeeConfig;
  kb: KbSourceState;
  private db: Db;

  constructor(connectionString?: string) {
    this.demo = demoIdsFromEnv();
    this.employee = defaultEmployee(this.demo.employeeName);
    this.kb = defaultKb();
    this.db = createDb(connectionString);
  }

  async ready(): Promise<void> {
    await ensureDemoOfficeSeed(this.db, {
      tenantId: this.demo.tenantId,
      officeId: this.demo.officeId,
      employeeId: this.demo.employeeId,
      employeeName: this.demo.employeeName,
      jobScopeText: this.employee.jobScope,
    });
    await this.reloadEmployee();
    await this.ensureDemoWorkflows(this.demo.officeId);
  }

  private mapWorkflow(
    row: typeof officeWorkflows.$inferSelect,
  ): OfficeWorkflow {
    const trigger = WorkflowTriggerSchema.parse(row.triggerJson);
    const steps = parseWorkflowSteps(row.stepsJson);
    const guardrails =
      row.guardrailsJson == null
        ? undefined
        : WorkflowGuardrailsSchema.parse(row.guardrailsJson);
    return OfficeWorkflowSchema.parse({
      id: row.id,
      officeId: row.officeId,
      name: row.name,
      description: row.description ?? undefined,
      enabled: row.enabled,
      trigger,
      steps,
      guardrails,
      bindToPackId: row.bindToPackId ?? null,
      templateKey: row.templateKey ?? undefined,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  private async reloadEmployee(): Promise<void> {
    const [emp] = await this.db
      .select()
      .from(employees)
      .where(eq(employees.id, this.demo.employeeId))
      .limit(1);
    const bindings = await this.db
      .select()
      .from(channelBindings)
      .where(eq(channelBindings.officeId, this.demo.officeId));

    const channels = { ...this.employee.channels };
    for (const b of bindings) {
      const status = b.status as string;
      if (b.type === "portal" && (status === "connected" || status === "disconnected")) {
        channels.portal = status;
      } else if (
        b.type === "sms" &&
        (status === "stub" ||
          status === "sandbox" ||
          status === "connected" ||
          status === "disconnected")
      ) {
        channels.sms = status;
      } else if (
        b.type === "email" &&
        (status === "stub" ||
          status === "mailpit" ||
          status === "connected" ||
          status === "disconnected")
      ) {
        channels.email = status;
      } else if (
        b.type === "whatsapp" &&
        (status === "stub" ||
          status === "sandbox" ||
          status === "connected" ||
          status === "disconnected")
      ) {
        channels.whatsapp = status;
      }
    }

    const [office] = await this.db
      .select()
      .from(offices)
      .where(eq(offices.id, this.demo.officeId))
      .limit(1);
    const policy = asOfficePolicy(office?.policyJson);
    const emptyRetrievePolicy =
      policy.emptyRetrievePolicy === "escalate" ||
      policy.emptyRetrievePolicy === "refuse"
        ? policy.emptyRetrievePolicy
        : undefined;

    if (emp) {
      this.demo.employeeName = emp.name;
      this.employee = {
        name: emp.name,
        jobScope: emp.jobScopeText,
        packId: emp.packId ?? null,
        emptyRetrievePolicy,
        avatarInitial: emp.name.slice(0, 1).toUpperCase(),
        status: asEmployeeStatus(emp.status),
        channels,
      };
    } else {
      this.employee = { ...this.employee, channels, emptyRetrievePolicy };
    }
  }

  async getOrCreateCase(args: {
    officeId: string;
    caseId?: string;
    customerRef: string;
    channel: string;
  }): Promise<CaseRow> {
    if (args.caseId) {
      const existing = await this.loadCase(args.officeId, args.caseId);
      if (existing) return existing;
    }

    const open = await this.db
      .select()
      .from(cases)
      .where(
        and(
          eq(cases.officeId, args.officeId),
          eq(cases.customerRef, args.customerRef),
          eq(cases.channel, args.channel),
          isNull(cases.takenOverBy),
        ),
      )
      .limit(1);
    if (open[0]) return mapCase(open[0]);

    const id = args.caseId ?? randomUUID();
    const [row] = await this.db
      .insert(cases)
      .values({
        id,
        officeId: args.officeId,
        channel: args.channel,
        customerRef: args.customerRef,
        status: "open",
        takenOverBy: null,
        disclosureShownAt: null,
        metaJson: {},
      })
      .returning();
    if (!row) throw new Error("case_create_failed");
    return mapCase(row);
  }

  async loadCase(officeId: string, caseId: string): Promise<CaseRow | null> {
    const [row] = await this.db
      .select()
      .from(cases)
      .where(and(eq(cases.id, caseId), eq(cases.officeId, officeId)))
      .limit(1);
    return row ? mapCase(row) : null;
  }

  async listCases(officeId: string): Promise<CaseRow[]> {
    const rows = await this.db
      .select()
      .from(cases)
      .where(eq(cases.officeId, officeId))
      .orderBy(asc(cases.id));
    return rows.map(mapCase);
  }

  async addMessage(
    row: Omit<MessageRow, "id" | "createdAt"> & { id?: string },
  ): Promise<MessageRow> {
    const id = row.id ?? randomUUID();
    const [inserted] = await this.db
      .insert(messages)
      .values({
        id,
        caseId: row.caseId,
        officeId: row.officeId,
        direction: row.direction,
        channel: row.channel,
        provider: row.provider ?? null,
        providerMessageId: row.providerMessageId ?? null,
        bodyS3OrText: row.body,
        actor: row.actor,
      })
      .returning();
    if (!inserted) throw new Error("message_insert_failed");

    if (row.direction === "inbound") {
      const [caseRow] = await this.db
        .select()
        .from(cases)
        .where(and(eq(cases.id, row.caseId), eq(cases.officeId, row.officeId)))
        .limit(1);
      if (caseRow) {
        const meta = { ...asMeta(caseRow.metaJson), lastInbound: row.body };
        await this.db
          .update(cases)
          .set({ metaJson: meta })
          .where(eq(cases.id, caseRow.id));
      }
    }

    return mapMessage(inserted);
  }

  async listMessages(officeId: string, caseId: string): Promise<MessageRow[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.officeId, officeId), eq(messages.caseId, caseId)))
      .orderBy(asc(messages.createdAt));
    return rows.map(mapMessage);
  }

  async claimProviderMessage(
    officeId: string,
    provider: string,
    providerMessageId: string | undefined,
  ): Promise<boolean> {
    if (!providerMessageId) return true;
    const [existing] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.officeId, officeId),
          eq(messages.provider, provider),
          eq(messages.providerMessageId, providerMessageId),
        ),
      )
      .limit(1);
    return !existing;
  }

  async takeover(
    officeId: string,
    caseId: string,
    actor: string,
  ): Promise<CaseRow | null> {
    const [row] = await this.db
      .update(cases)
      .set({
        takenOverBy: actor,
        takenOverAt: new Date(),
        status: "taken_over",
      })
      .where(and(eq(cases.id, caseId), eq(cases.officeId, officeId)))
      .returning();
    if (!row) return null;

    await this.db
      .update(employees)
      .set({ status: "paused" })
      .where(eq(employees.id, this.demo.employeeId));
    this.employee.status = "paused";
    return mapCase(row);
  }

  async release(officeId: string, caseId: string): Promise<CaseRow | null> {
    const [row] = await this.db
      .update(cases)
      .set({
        takenOverBy: null,
        takenOverAt: null,
        status: "open",
      })
      .where(and(eq(cases.id, caseId), eq(cases.officeId, officeId)))
      .returning();
    if (!row) return null;

    await this.db
      .update(employees)
      .set({ status: "on_duty" })
      .where(eq(employees.id, this.demo.employeeId));
    this.employee.status = "on_duty";
    return mapCase(row);
  }

  async markDisclosure(officeId: string, caseId: string): Promise<void> {
    await this.db
      .update(cases)
      .set({ disclosureShownAt: new Date() })
      .where(and(eq(cases.id, caseId), eq(cases.officeId, officeId)));
  }

  async createInternalTask(args: {
    id: string;
    officeId: string;
    caseId?: string;
    title: string;
  }): Promise<InternalTaskRow> {
    const [row] = await this.db
      .insert(internalTasks)
      .values({
        id: args.id,
        officeId: args.officeId,
        caseId: args.caseId ?? null,
        title: args.title,
        status: "open",
      })
      .returning();
    if (!row) throw new Error("internal_task_create_failed");

    await enqueueOutbox(this.db, {
      officeId: args.officeId,
      type: "internal_task.created",
      idempotencyKey: `internal_task:${args.id}`,
      payloadJson: {
        taskId: args.id,
        caseId: args.caseId ?? null,
        title: args.title,
      },
    });

    return mapTask(row);
  }

  async updateEmployee(
    patch: Partial<
      Pick<
        EmployeeConfig,
        "name" | "jobScope" | "packId" | "emptyRetrievePolicy"
      >
    >,
  ): Promise<EmployeeConfig> {
    const nextName = patch.name ?? this.employee.name;
    const nextScope = patch.jobScope ?? this.employee.jobScope;
    const nextPackId =
      patch.packId !== undefined ? patch.packId : this.employee.packId;
    const nextEmpty =
      patch.emptyRetrievePolicy !== undefined
        ? patch.emptyRetrievePolicy
        : this.employee.emptyRetrievePolicy;
    await this.db
      .update(employees)
      .set({
        name: nextName,
        jobScopeText: nextScope,
        packId: nextPackId,
      })
      .where(eq(employees.id, this.demo.employeeId));

    if (patch.emptyRetrievePolicy !== undefined) {
      const [office] = await this.db
        .select()
        .from(offices)
        .where(eq(offices.id, this.demo.officeId))
        .limit(1);
      const policy = asOfficePolicy(office?.policyJson);
      const nextPolicy: OfficePolicyJson = { ...policy };
      if (patch.emptyRetrievePolicy == null) {
        delete nextPolicy.emptyRetrievePolicy;
      } else {
        nextPolicy.emptyRetrievePolicy = patch.emptyRetrievePolicy;
      }
      await this.db
        .update(offices)
        .set({ policyJson: nextPolicy })
        .where(eq(offices.id, this.demo.officeId));
    }

    this.demo.employeeName = nextName;
    this.employee.name = nextName;
    this.employee.jobScope = nextScope;
    this.employee.packId = nextPackId;
    this.employee.emptyRetrievePolicy = nextEmpty;
    this.employee.avatarInitial = nextName.slice(0, 1).toUpperCase();
    return this.employee;
  }

  async offboardOffice(officeId: string): Promise<{
    cleared: {
      cases: number;
      messages: number;
      policyDrafts: number;
      channelBindings: number;
      knowledgeSources: number;
    };
  }> {
    const caseRows = await this.db
      .select({ id: cases.id })
      .from(cases)
      .where(eq(cases.officeId, officeId));
    const caseIds = caseRows.map((c) => c.id);

    const msgRows = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.officeId, officeId));
    if (msgRows.length) {
      await this.db.delete(messages).where(eq(messages.officeId, officeId));
    }

    await this.db
      .delete(activityEvents)
      .where(eq(activityEvents.officeId, officeId));

    const draftRows = await this.db
      .select({ id: policyDrafts.id })
      .from(policyDrafts)
      .where(eq(policyDrafts.officeId, officeId));
    if (draftRows.length) {
      await this.db
        .delete(policyDrafts)
        .where(eq(policyDrafts.officeId, officeId));
    }

    await this.db
      .delete(officeWorkflows)
      .where(eq(officeWorkflows.officeId, officeId));

    await this.db
      .delete(internalTasks)
      .where(eq(internalTasks.officeId, officeId));

    if (caseIds.length) {
      await this.db.delete(cases).where(eq(cases.officeId, officeId));
    }

    const sourceRows = await this.db
      .select({ id: knowledgeSources.id })
      .from(knowledgeSources)
      .where(eq(knowledgeSources.officeId, officeId));
    const sourceIds = sourceRows.map((s) => s.id);
    if (sourceIds.length) {
      const docs = await this.db
        .select({ id: knowledgeDocuments.id })
        .from(knowledgeDocuments)
        .where(inArray(knowledgeDocuments.sourceId, sourceIds));
      const docIds = docs.map((d) => d.id);
      if (docIds.length) {
        await this.db
          .delete(knowledgeChunks)
          .where(inArray(knowledgeChunks.documentId, docIds));
        await this.db
          .delete(knowledgeDocuments)
          .where(inArray(knowledgeDocuments.id, docIds));
      }
      await this.db
        .delete(knowledgeSources)
        .where(eq(knowledgeSources.officeId, officeId));
    }

    const bindingRows = await this.db
      .select({ id: channelBindings.id })
      .from(channelBindings)
      .where(eq(channelBindings.officeId, officeId));
    if (bindingRows.length) {
      await this.db
        .delete(channelBindings)
        .where(eq(channelBindings.officeId, officeId));
    }

    await this.db.delete(costMeters).where(eq(costMeters.officeId, officeId));

    await this.db
      .update(offices)
      .set({
        status: "offboarded",
        policyJson: sql`COALESCE(${offices.policyJson}, '{}'::jsonb) || '{"offboarded":true}'::jsonb`,
      })
      .where(eq(offices.id, officeId));

    if (officeId === this.demo.officeId) {
      this.employee.channels = {
        portal: "disconnected",
        sms: "stub",
        email: "stub",
        whatsapp: "stub",
      };
      this.kb = {
        ...this.kb,
        status: "failed",
        chunkCount: 0,
        syncedAt: null,
        lastJob: null,
      };
    }

    return {
      cleared: {
        cases: caseIds.length,
        messages: msgRows.length,
        policyDrafts: draftRows.length,
        channelBindings: bindingRows.length,
        knowledgeSources: sourceIds.length,
      },
    };
  }

  async connectChannel(
    type: keyof EmployeeConfig["channels"],
    status?: EmployeeConfig["channels"][keyof EmployeeConfig["channels"]],
  ): Promise<EmployeeConfig> {
    let next: string;
    if (type === "portal") {
      next = "connected";
      this.employee.channels.portal = "connected";
    } else if (type === "sms") {
      next =
        (status as EmployeeConfig["channels"]["sms"] | undefined) ?? "stub";
      this.employee.channels.sms = next as EmployeeConfig["channels"]["sms"];
    } else if (type === "email") {
      next =
        (status as EmployeeConfig["channels"]["email"] | undefined) ?? "stub";
      this.employee.channels.email =
        next as EmployeeConfig["channels"]["email"];
    } else {
      next =
        (status as EmployeeConfig["channels"]["whatsapp"] | undefined) ??
        "stub";
      this.employee.channels.whatsapp =
        next as EmployeeConfig["channels"]["whatsapp"];
    }

    const provider =
      type === "portal"
        ? "portal"
        : type === "sms"
          ? "twilio"
          : type === "email"
            ? "postmark"
            : "twilio-whatsapp";

    const existing = await this.db
      .select()
      .from(channelBindings)
      .where(
        and(
          eq(channelBindings.officeId, this.demo.officeId),
          eq(channelBindings.type, type),
        ),
      )
      .limit(1);

    if (existing[0]) {
      await this.db
        .update(channelBindings)
        .set({ status: next, provider })
        .where(eq(channelBindings.id, existing[0].id));
    } else {
      await this.db.insert(channelBindings).values({
        officeId: this.demo.officeId,
        type,
        provider,
        status: next,
      });
    }
    return this.employee;
  }

  async markSynced(): Promise<KbSourceState> {
    const started = Date.now();
    this.kb.status = "healthy";
    this.kb.syncedAt = new Date().toISOString();
    this.kb.lastJob = {
      indexed: this.kb.chunkCount,
      errors: 0,
      durationMs: Math.max(80, Date.now() - started + 80),
    };
    await this.db
      .update(employees)
      .set({ status: "on_duty" })
      .where(eq(employees.id, this.demo.employeeId));
    this.employee.status = "on_duty";

    await enqueueOutbox(this.db, {
      officeId: this.demo.officeId,
      type: "kb.fixture.synced",
      idempotencyKey: `kb.fixture.synced:${this.kb.id}:${this.kb.syncedAt}`,
      payloadJson: {
        sourceId: this.kb.id,
        indexed: this.kb.chunkCount,
      },
    });

    return this.kb;
  }

  private mapPolicyDraft(
    row: typeof policyDrafts.$inferSelect,
  ): PolicyDraft {
    return {
      id: row.id,
      officeId: row.officeId,
      caseId: row.caseId,
      messageId: row.messageId,
      kind: (row.kind as PolicyDraft["kind"]) || "kb_article",
      title: row.title,
      body: row.body,
      status: row.status as PolicyDraft["status"],
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      approvedBy: row.approvedBy ?? undefined,
      approvedAt: row.approvedAt?.toISOString(),
      syncedAt: row.syncedAt?.toISOString(),
      knowledgeSourceId: row.knowledgeSourceId ?? undefined,
      rejectedBy: row.rejectedBy ?? undefined,
      rejectedAt: row.rejectedAt?.toISOString(),
    };
  }

  async createPolicyDraft(
    draft: Omit<PolicyDraft, "id" | "createdAt" | "status"> & {
      id?: string;
      status?: PolicyDraft["status"];
      createdAt?: string;
    },
  ): Promise<PolicyDraft> {
    const id = draft.id ?? randomUUID();
    const createdAt = draft.createdAt ? new Date(draft.createdAt) : new Date();
    const status = draft.status ?? "draft";
    await this.db.insert(policyDrafts).values({
      id,
      officeId: draft.officeId,
      caseId: draft.caseId,
      messageId: draft.messageId,
      kind: draft.kind ?? "kb_article",
      title: draft.title,
      body: draft.body,
      status,
      createdBy: draft.createdBy,
      createdAt,
      approvedBy: draft.approvedBy ?? null,
      approvedAt: draft.approvedAt ? new Date(draft.approvedAt) : null,
      syncedAt: draft.syncedAt ? new Date(draft.syncedAt) : null,
      knowledgeSourceId: draft.knowledgeSourceId ?? null,
      rejectedBy: draft.rejectedBy ?? null,
      rejectedAt: draft.rejectedAt ? new Date(draft.rejectedAt) : null,
    });
    const [row] = await this.db
      .select()
      .from(policyDrafts)
      .where(eq(policyDrafts.id, id))
      .limit(1);
    return this.mapPolicyDraft(row!);
  }

  async listPolicyDrafts(
    officeId: string,
    opts?: { status?: PolicyDraft["status"] },
  ): Promise<PolicyDraft[]> {
    const rows = opts?.status
      ? await this.db
          .select()
          .from(policyDrafts)
          .where(
            and(
              eq(policyDrafts.officeId, officeId),
              eq(policyDrafts.status, opts.status),
            ),
          )
          .orderBy(asc(policyDrafts.createdAt))
      : await this.db
          .select()
          .from(policyDrafts)
          .where(eq(policyDrafts.officeId, officeId))
          .orderBy(asc(policyDrafts.createdAt));
    return rows.map((r) => this.mapPolicyDraft(r));
  }

  async getPolicyDraft(
    officeId: string,
    draftId: string,
  ): Promise<PolicyDraft | null> {
    const [row] = await this.db
      .select()
      .from(policyDrafts)
      .where(
        and(
          eq(policyDrafts.id, draftId),
          eq(policyDrafts.officeId, officeId),
        ),
      )
      .limit(1);
    return row ? this.mapPolicyDraft(row) : null;
  }

  async updatePolicyDraft(
    officeId: string,
    draftId: string,
    patch: Partial<
      Pick<
        PolicyDraft,
        | "status"
        | "approvedBy"
        | "approvedAt"
        | "syncedAt"
        | "knowledgeSourceId"
        | "title"
        | "body"
        | "rejectedBy"
        | "rejectedAt"
      >
    >,
  ): Promise<PolicyDraft | null> {
    const existing = await this.getPolicyDraft(officeId, draftId);
    if (!existing) return null;

    await this.db
      .update(policyDrafts)
      .set({
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.approvedBy !== undefined
          ? { approvedBy: patch.approvedBy }
          : {}),
        ...(patch.approvedAt !== undefined
          ? { approvedAt: new Date(patch.approvedAt) }
          : {}),
        ...(patch.syncedAt !== undefined
          ? { syncedAt: new Date(patch.syncedAt) }
          : {}),
        ...(patch.knowledgeSourceId !== undefined
          ? { knowledgeSourceId: patch.knowledgeSourceId }
          : {}),
        ...(patch.rejectedBy !== undefined
          ? { rejectedBy: patch.rejectedBy }
          : {}),
        ...(patch.rejectedAt !== undefined
          ? { rejectedAt: new Date(patch.rejectedAt) }
          : {}),
      })
      .where(
        and(
          eq(policyDrafts.id, draftId),
          eq(policyDrafts.officeId, officeId),
        ),
      );

    return this.getPolicyDraft(officeId, draftId);
  }

  async listWorkflows(officeId: string): Promise<OfficeWorkflow[]> {
    const rows = await this.db
      .select()
      .from(officeWorkflows)
      .where(eq(officeWorkflows.officeId, officeId))
      .orderBy(asc(officeWorkflows.name));
    return rows.map((r) => this.mapWorkflow(r));
  }

  async getWorkflow(
    officeId: string,
    workflowId: string,
  ): Promise<OfficeWorkflow | null> {
    const [row] = await this.db
      .select()
      .from(officeWorkflows)
      .where(
        and(
          eq(officeWorkflows.id, workflowId),
          eq(officeWorkflows.officeId, officeId),
        ),
      )
      .limit(1);
    return row ? this.mapWorkflow(row) : null;
  }

  async createWorkflow(
    officeId: string,
    input: CreateOfficeWorkflow,
  ): Promise<OfficeWorkflow> {
    const row = materializeWorkflow(officeId, input);
    await this.db.insert(officeWorkflows).values({
      id: row.id,
      officeId: row.officeId,
      name: row.name,
      description: row.description ?? null,
      enabled: row.enabled,
      triggerJson: row.trigger,
      stepsJson: row.steps,
      guardrailsJson: row.guardrails ?? null,
      bindToPackId: row.bindToPackId ?? null,
      templateKey: row.templateKey ?? null,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    });
    return row;
  }

  async updateWorkflow(
    officeId: string,
    workflowId: string,
    patch: UpdateOfficeWorkflow,
  ): Promise<OfficeWorkflow | null> {
    const existing = await this.getWorkflow(officeId, workflowId);
    if (!existing) return null;
    const next: OfficeWorkflow = {
      ...existing,
      name: patch.name ?? existing.name,
      description:
        patch.description === null
          ? undefined
          : (patch.description ?? existing.description),
      enabled: patch.enabled ?? existing.enabled,
      trigger: patch.trigger ?? existing.trigger,
      steps: patch.steps ?? existing.steps,
      guardrails:
        patch.guardrails === null
          ? undefined
          : (patch.guardrails ?? existing.guardrails),
      bindToPackId:
        patch.bindToPackId !== undefined
          ? patch.bindToPackId
          : existing.bindToPackId,
      updatedAt: new Date().toISOString(),
    };
    await this.db
      .update(officeWorkflows)
      .set({
        name: next.name,
        description: next.description ?? null,
        enabled: next.enabled,
        triggerJson: next.trigger,
        stepsJson: next.steps,
        guardrailsJson: next.guardrails ?? null,
        bindToPackId: next.bindToPackId ?? null,
        updatedAt: new Date(next.updatedAt),
      })
      .where(
        and(
          eq(officeWorkflows.id, workflowId),
          eq(officeWorkflows.officeId, officeId),
        ),
      );
    return next;
  }

  async deleteWorkflow(officeId: string, workflowId: string): Promise<boolean> {
    const existing = await this.getWorkflow(officeId, workflowId);
    if (!existing) return false;
    await this.db
      .delete(officeWorkflows)
      .where(
        and(
          eq(officeWorkflows.id, workflowId),
          eq(officeWorkflows.officeId, officeId),
        ),
      );
    return true;
  }

  async ensureDemoWorkflows(officeId: string): Promise<void> {
    const existing = await this.listWorkflows(officeId);
    if (existing.length > 0) return;
    for (const create of demoWorkflowCreates()) {
      await this.createWorkflow(officeId, create);
    }
  }
}
