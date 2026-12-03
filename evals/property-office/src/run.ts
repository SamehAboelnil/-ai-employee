/**
 * Property Office pack workflow eval harness.
 * MockPmsConnector + mock LLM — no PropertyMe / Bedrock / Docker.
 *
 * Parallel to evals/grounding (does not replace grounding).
 * Usage: pnpm eval:property  |  make eval-property  |  (via root pnpm eval)
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GenericAgent,
  type CaseState,
} from "@ai-employee/foundation-agent";
import {
  MemoryActivityWriter,
  MemoryAuditWriter,
} from "@ai-employee/foundation-audit";
import { resetPackRegistry } from "@ai-employee/foundation-contracts";
import { FixtureRetriever } from "@ai-employee/foundation-knowledge";
import { MockLlmGateway } from "@ai-employee/foundation-llm";
import {
  MockPmsConnector,
  PROPERTY_OFFICE_PACK_ID,
  createPropertyOfficeToolHandlers,
  registerPropertyOfficePack,
  runArrearsSoftCollect,
  runEnquiryIntake,
  runMaintenanceNoteCreate,
  type PackToolHandler,
  type PmsBalance,
  type PmsEnquiry,
} from "@ai-employee/pack-property-office";
import { routePackTool } from "@ai-employee/packs-boot";

const OFFICE = "11111111-1111-4111-8111-111111111111";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_PATH = path.resolve(__dirname, "../golden.json");

type WorkflowExpect = {
  intent?: string;
  next?: string;
  status?: string;
  hardshipStop?: boolean;
  approvalRequired?: boolean;
  approvalApproved?: boolean;
  noteKind?: string;
  noteAbsent?: boolean;
};

type AgentExpect = {
  packTool?: string;
  packToolAbsent?: boolean;
  outcome?: string;
  packResultStatus?: string;
};

type BalanceSeed = {
  tenancyRef: string;
  amountDueAud: number;
  daysOverdue: number;
  hardshipStop?: boolean;
  enquiryId?: string;
};

type GoldenCase = {
  id: string;
  kind: "workflow" | "agent";
  workflow?: "enquiry_intake" | "maintenance_note_create" | "arrears_soft_collect";
  query?: string;
  customerRef?: string;
  input?: Record<string, unknown>;
  seed?: { balances?: BalanceSeed[] };
  expect: WorkflowExpect & AgentExpect;
  notes?: string;
};

type CaseResult = {
  id: string;
  kind: string;
  ok: boolean;
  failures: string[];
  detail: string;
};

function loadGolden(): GoldenCase[] {
  const raw = JSON.parse(readFileSync(GOLDEN_PATH, "utf8")) as GoldenCase[];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`No golden cases in ${GOLDEN_PATH}`);
  }
  return raw;
}

function makePms(seed?: GoldenCase["seed"]): MockPmsConnector {
  const enquiries: PmsEnquiry[] = [
    {
      id: "enq_eval_1",
      officeId: OFFICE,
      subject: "Eval seed enquiry",
      body: "Seeded for maintenance note evals",
      status: "open",
      intent: "maintenance",
      channel: "sms",
      customerRef: "tenant:eval-1",
      externalRef: "mock:enq_eval_1",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  const balances: PmsBalance[] = [
    {
      tenancyRef: "tenancy:mock-1",
      officeId: OFFICE,
      amountDueAud: 850,
      daysOverdue: 14,
      currency: "AUD",
      asOf: "2026-01-01T00:00:00.000Z",
      hardshipStop: false,
      customerRef: "tenant:mock-1",
      contactChannel: "sms",
      contactTo: "+61400000001",
      enquiryId: "enq_eval_1",
    },
  ];
  if (seed?.balances?.length) {
    for (const row of seed.balances) {
      balances.push({
        tenancyRef: row.tenancyRef,
        officeId: OFFICE,
        amountDueAud: row.amountDueAud,
        daysOverdue: row.daysOverdue,
        currency: "AUD",
        asOf: "2026-01-01T00:00:00.000Z",
        hardshipStop: row.hardshipStop ?? false,
        customerRef: row.tenancyRef,
        contactChannel: "sms",
        enquiryId: row.enquiryId ?? "enq_eval_1",
      });
    }
  }
  return new MockPmsConnector({ enquiries, balances });
}

function checkWorkflowExpect(
  expect: WorkflowExpect,
  actual: Record<string, unknown>,
): string[] {
  const failures: string[] = [];
  if (expect.intent !== undefined && actual.intent !== expect.intent) {
    failures.push(`intent expected=${expect.intent} actual=${String(actual.intent)}`);
  }
  if (expect.next !== undefined && actual.next !== expect.next) {
    failures.push(`next expected=${expect.next} actual=${String(actual.next)}`);
  }
  if (expect.status !== undefined && actual.status !== expect.status) {
    failures.push(`status expected=${expect.status} actual=${String(actual.status)}`);
  }
  if (
    expect.hardshipStop !== undefined &&
    actual.hardshipStop !== expect.hardshipStop
  ) {
    failures.push(
      `hardshipStop expected=${expect.hardshipStop} actual=${String(actual.hardshipStop)}`,
    );
  }
  const approval = actual.approval as
    | { required?: boolean; approved?: boolean }
    | null
    | undefined;
  if (expect.approvalRequired !== undefined) {
    if (!approval || approval.required !== expect.approvalRequired) {
      failures.push(
        `approval.required expected=${expect.approvalRequired} actual=${String(approval?.required)}`,
      );
    }
  }
  if (expect.approvalApproved !== undefined) {
    if (!approval || approval.approved !== expect.approvalApproved) {
      failures.push(
        `approval.approved expected=${expect.approvalApproved} actual=${String(approval?.approved)}`,
      );
    }
  }
  const note = actual.note as { kind?: string } | null | undefined;
  if (expect.noteAbsent) {
    if (note) failures.push("noteAbsent: note was present");
  }
  if (expect.noteKind !== undefined) {
    if (!note || note.kind !== expect.noteKind) {
      failures.push(
        `note.kind expected=${expect.noteKind} actual=${String(note?.kind)}`,
      );
    }
  }
  return failures;
}

async function runWorkflowCase(c: GoldenCase): Promise<CaseResult> {
  const pms = makePms(c.seed);
  const input: Record<string, unknown> = { ...(c.input ?? {}) };
  let actual: Record<string, unknown>;

  switch (c.workflow) {
    case "enquiry_intake": {
      const result = await runEnquiryIntake(pms, {
        officeId: OFFICE,
        subject: String(input.subject ?? ""),
        body: String(input.body ?? ""),
        channel: typeof input.channel === "string" ? input.channel : undefined,
        dedupeKey: `eval:${c.id}`,
      });
      actual = result as unknown as Record<string, unknown>;
      break;
    }
    case "maintenance_note_create": {
      const result = await runMaintenanceNoteCreate(pms, {
        enquiryId: "enq_eval_1",
        body: String(input.body ?? ""),
        estimatedSpendAud:
          typeof input.estimatedSpendAud === "number"
            ? input.estimatedSpendAud
            : 0,
        spendCapAud:
          typeof input.spendCapAud === "number" ? input.spendCapAud : 500,
        autoApprove:
          typeof input.autoApprove === "boolean" ? input.autoApprove : undefined,
        dedupeKey: `eval:${c.id}`,
      });
      actual = result as unknown as Record<string, unknown>;
      break;
    }
    case "arrears_soft_collect": {
      const result = await runArrearsSoftCollect(pms, {
        officeId: OFFICE,
        tenancyRef: String(input.tenancyRef ?? "tenancy:mock-1"),
        inboundText:
          typeof input.inboundText === "string" ? input.inboundText : undefined,
        reminderBody:
          typeof input.reminderBody === "string"
            ? input.reminderBody
            : "Friendly reminder: your rent account appears overdue. Please contact the office if you need help.",
        estimatedSpendAud:
          typeof input.estimatedSpendAud === "number"
            ? input.estimatedSpendAud
            : 0,
        spendCapAud:
          typeof input.spendCapAud === "number" ? input.spendCapAud : 500,
        autoApprove:
          typeof input.autoApprove === "boolean" ? input.autoApprove : undefined,
        dedupeKey: `eval:${c.id}`,
      });
      actual = result as unknown as Record<string, unknown>;
      break;
    }
    default:
      return {
        id: c.id,
        kind: "workflow",
        ok: false,
        failures: [`unknown workflow ${String(c.workflow)}`],
        detail: "",
      };
  }

  const failures = checkWorkflowExpect(c.expect, actual);
  const detailParts = [
    actual.workflow ? `workflow=${String(actual.workflow)}` : null,
    actual.status ? `status=${String(actual.status)}` : null,
    actual.intent ? `intent=${String(actual.intent)}` : null,
    actual.next ? `next=${String(actual.next)}` : null,
  ].filter(Boolean);
  return {
    id: c.id,
    kind: "workflow",
    ok: failures.length === 0,
    failures,
    detail: detailParts.join("; "),
  };
}

async function runAgentCase(c: GoldenCase): Promise<CaseResult> {
  resetPackRegistry();
  registerPropertyOfficePack({ enabled: true });

  const caseId = randomUUID();
  const pms = makePms(c.seed);
  const handlers = createPropertyOfficeToolHandlers(pms);
  const lastPackResult: { status?: string; tool?: string } = {};

  const wrappedHandlers: Record<string, PackToolHandler> = {};
  for (const [name, handler] of Object.entries(handlers)) {
    wrappedHandlers[name] = async (input) => {
      const result = await handler(input);
      const status =
        result && typeof result === "object" && "status" in result
          ? String((result as { status: unknown }).status)
          : undefined;
      lastPackResult.tool = name;
      lastPackResult.status = status;
      return result;
    };
  }

  const cases = new Map<string, CaseState>();
  cases.set(caseId, {
    id: caseId,
    officeId: OFFICE,
    channel: "portal",
    customerRef: c.customerRef ?? `eval-${c.id}`,
    takenOverBy: null,
    disclosureShownAt: new Date().toISOString(),
    lastInbound: c.query ?? "",
  });

  const agent = new GenericAgent({
    retriever: new FixtureRetriever(),
    llm: new MockLlmGateway(),
    audit: new MemoryAuditWriter(),
    activity: new MemoryActivityWriter(),
    emptyRetrievePolicy: "refuse",
    loadCase: async (officeId, id) => {
      const row = cases.get(id);
      if (!row || row.officeId !== officeId) return null;
      return row;
    },
    resolveEmployeePackId: async () => PROPERTY_OFFICE_PACK_ID,
    loadPackToolHandlers: async () => wrappedHandlers,
    routePackTool: async (args) => routePackTool(args),
  });

  const result = await agent.turn({
    officeId: OFFICE,
    caseId,
    trigger: "inbound",
  });

  const failures: string[] = [];
  const invoked = result.packToolsInvoked ?? [];

  if (c.expect.outcome && result.outcome !== c.expect.outcome) {
    failures.push(
      `outcome expected=${c.expect.outcome} actual=${result.outcome}`,
    );
  }
  if (c.expect.packToolAbsent) {
    if (invoked.length > 0) {
      failures.push(`packToolAbsent: invoked ${invoked.join(",")}`);
    }
  }
  if (c.expect.packTool) {
    if (!invoked.includes(c.expect.packTool)) {
      failures.push(
        `packTool expected=${c.expect.packTool} actual=${invoked.join(",") || "none"}`,
      );
    }
  }
  if (
    c.expect.packResultStatus !== undefined &&
    lastPackResult.status !== c.expect.packResultStatus
  ) {
    failures.push(
      `packResultStatus expected=${c.expect.packResultStatus} actual=${String(lastPackResult.status)}`,
    );
  }

  return {
    id: c.id,
    kind: "agent",
    ok: failures.length === 0,
    failures,
    detail: `outcome=${result.outcome}; pack=${invoked.join("|") || "none"}${
      lastPackResult.status ? `; status=${lastPackResult.status}` : ""
    }`,
  };
}

async function runCase(c: GoldenCase): Promise<CaseResult> {
  if (c.kind === "agent") return runAgentCase(c);
  return runWorkflowCase(c);
}

async function main() {
  const golden = loadGolden();
  console.log(
    `Property Office pack eval — ${golden.length} cases (MockPms + mock LLM, no PropertyMe/Bedrock)`,
  );
  console.log(`Fixtures: ${GOLDEN_PATH}`);
  console.log("");

  const results: CaseResult[] = [];
  for (const c of golden) {
    results.push(await runCase(c));
  }

  let pass = 0;
  let fail = 0;
  let workflowOk = 0;
  let agentOk = 0;

  for (const r of results) {
    if (r.ok) {
      pass++;
      if (r.kind === "workflow") workflowOk++;
      if (r.kind === "agent") agentOk++;
      console.log(`PASS  ${r.id}  (${r.detail})`);
    } else {
      fail++;
      console.log(`FAIL  ${r.id}`);
      for (const f of r.failures) console.log(`      - ${f}`);
    }
  }

  console.log("");
  console.log("─".repeat(56));
  console.log(
    `Summary: ${pass} passed / ${fail} failed / ${results.length} total`,
  );
  console.log(`  workflow checks passed: ${workflowOk}`);
  console.log(`  agent+mock-LLM checks passed: ${agentOk}`);
  console.log("─".repeat(56));

  if (fail > 0) {
    process.exitCode = 1;
    console.error("EVAL FAIL");
  } else {
    console.log("EVAL PASS");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
