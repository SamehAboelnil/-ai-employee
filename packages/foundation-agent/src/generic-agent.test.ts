import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MemoryActivityWriter,
  MemoryAuditWriter,
} from "@ai-employee/foundation-audit";
import { FixtureRetriever } from "@ai-employee/foundation-knowledge";
import { MockLlmGateway } from "@ai-employee/foundation-llm";
import { GenericAgent, type CaseState } from "./generic-agent.js";
import { BudgetTracker, DEFAULT_BUDGETS } from "./budgets.js";
import { ToolBus } from "./toolbus.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";

function makeCase(overrides: Partial<CaseState> = {}): CaseState {
  return {
    id: randomUUID(),
    officeId: OFFICE,
    channel: "portal",
    customerRef: "customer-1",
    takenOverBy: null,
    disclosureShownAt: null,
    lastInbound: "What are the office hours for support?",
    ...overrides,
  };
}

function makeAgent(opts?: {
  cases?: Map<string, CaseState>;
  emptyRetrievePolicy?: "refuse" | "escalate";
  budgets?: Partial<typeof DEFAULT_BUDGETS>;
  outbound?: string[];
  tasks?: { title: string }[];
  packId?: string | null;
  packHandlers?: Record<string, (input: Record<string, unknown>) => Promise<unknown>>;
}) {
  const cases = opts?.cases ?? new Map<string, CaseState>();
  const outbound: string[] = opts?.outbound ?? [];
  const tasks: { title: string }[] = opts?.tasks ?? [];
  const audit = new MemoryAuditWriter();
  const activity = new MemoryActivityWriter();

  const agent = new GenericAgent({
    retriever: new FixtureRetriever(),
    llm: new MockLlmGateway(),
    audit,
    activity,
    emptyRetrievePolicy: opts?.emptyRetrievePolicy,
    budgets: opts?.budgets,
    loadCase: async (officeId, caseId) => {
      const row = cases.get(caseId);
      if (!row || row.officeId !== officeId) return null;
      return row;
    },
    saveOutbound: async ({ body }) => {
      outbound.push(body);
    },
    markDisclosure: async (_o, caseId) => {
      const row = cases.get(caseId);
      if (row) row.disclosureShownAt = new Date().toISOString();
    },
    createInternalTask: async ({ title }) => {
      tasks.push({ title });
      return { title, id: randomUUID() };
    },
    resolveEmployeePackId: async () => opts?.packId ?? null,
    loadPackToolHandlers: opts?.packHandlers
      ? async () => opts.packHandlers!
      : undefined,
  });

  return { agent, audit, activity, cases, outbound, tasks };
}

describe("BudgetTracker", () => {
  it("enforces tool and llm caps", () => {
    const t = new BudgetTracker({
      ...DEFAULT_BUDGETS,
      maxToolCalls: 2,
      maxLlmCalls: 1,
    });
    expect(t.canInvokeTool()).toBe(true);
    t.recordTool();
    t.recordTool();
    expect(t.canInvokeTool()).toBe(false);
    expect(t.canInvokeLlm()).toBe(true);
    t.recordLlm(100);
    expect(t.canInvokeLlm()).toBe(false);
  });
});

describe("ToolBus", () => {
  it("rejects unknown tools and invalid inputs", async () => {
    const bus = new ToolBus();
    bus.register("search_kb", async () => []);
    await expect(bus.invoke("hack_the_planet", {})).rejects.toThrow(
      /not allowed/,
    );
    await expect(
      bus.invoke("search_kb", { officeId: "not-a-uuid", query: "x" }),
    ).rejects.toThrow(/Invalid input/);
  });

  it("lists exactly the five foundation tools when all registered", () => {
    const bus = new ToolBus();
    for (const name of [
      "search_kb",
      "get_chunk",
      "send_channel",
      "escalate_human",
      "create_internal_task",
    ] as const) {
      bus.register(name, async () => ({ ok: true }));
    }
    expect(bus.listFoundation()).toHaveLength(5);
    expect(bus.list()).toHaveLength(5);
  });

  it("registers opaque pack tools without colliding with foundation", async () => {
    const bus = new ToolBus();
    bus.register("search_kb", async () => []);
    bus.registerPack("demo_workflow", async (input) => ({
      ok: true,
      echo: input,
    }));
    expect(bus.listPack()).toEqual(["demo_workflow"]);
    expect(bus.list()).toContain("demo_workflow");
    expect(() =>
      bus.registerPack("search_kb", async () => ({})),
    ).toThrow(/collides/);
    const result = await bus.invoke("demo_workflow", { n: 1 });
    expect(result).toEqual({ ok: true, echo: { n: 1 } });
    bus.clearPackTools();
    expect(bus.listPack()).toEqual([]);
    await expect(bus.invoke("demo_workflow", {})).rejects.toThrow(/not allowed/);
  });
});

describe("GenericAgent.turn", () => {
  it("grounds when KB hits exist and emits activity", async () => {
    const row = makeCase();
    const { agent, activity, audit, outbound } = makeAgent({
      cases: new Map([[row.id, row]]),
    });

    const result = await agent.turn({
      officeId: OFFICE,
      caseId: row.id,
      trigger: "inbound",
    });

    expect(result.outcome).toBe("grounded");
    expect(result.citationIds?.length).toBeGreaterThan(0);
    expect(outbound[0]).toContain("AI employee");
    expect(outbound[0]).toMatch(/handbook|hours|Cited/i);

    const events = await activity.list(OFFICE, row.id, result.turnId);
    const types = events.map((e) => e.type);
    expect(types).toContain("agent.listening");
    expect(types).toContain("agent.retrieving");
    expect(types).toContain("agent.grounded");

    const audits = await audit.list(OFFICE, row.id);
    expect(audits.some((a) => a.type === "answer.grounded")).toBe(true);
    expect(audits.some((a) => a.type === "tool.requested")).toBe(true);
    expect(audits.some((a) => a.type === "disclosure.shown")).toBe(true);
  });

  it("refuses when retrieve is empty", async () => {
    const row = makeCase({
      lastInbound: "zzzzqxqnonexistenttokenxyz",
    });
    const { agent, activity, outbound } = makeAgent({
      cases: new Map([[row.id, row]]),
    });

    const result = await agent.turn({
      officeId: OFFICE,
      caseId: row.id,
      trigger: "inbound",
    });

    expect(result.outcome).toBe("refused");
    expect(result.reason).toBe("empty_retrieve");
    expect(outbound[0]?.toLowerCase()).toContain("escalate");

    const events = await activity.list(OFFICE, row.id, result.turnId);
    expect(events.some((e) => e.type === "agent.refused")).toBe(true);
  });

  it("escalates when policy is escalate on empty retrieve", async () => {
    const row = makeCase({
      lastInbound: "zzzzqxqnonexistenttokenxyz",
    });
    const tasks: { title: string }[] = [];
    const { agent, activity } = makeAgent({
      cases: new Map([[row.id, row]]),
      emptyRetrievePolicy: "escalate",
      tasks,
    });

    const result = await agent.turn({
      officeId: OFFICE,
      caseId: row.id,
      trigger: "inbound",
    });

    expect(result.outcome).toBe("escalated");
    expect(tasks.length).toBe(1);
    const events = await activity.list(OFFICE, row.id, result.turnId);
    expect(events.some((e) => e.type === "agent.escalating")).toBe(true);
  });

  it("pauses outbound when HITL takeover is set", async () => {
    const row = makeCase({ takenOverBy: "admin-1" });
    const { agent, outbound, activity } = makeAgent({
      cases: new Map([[row.id, row]]),
    });

    const result = await agent.turn({
      officeId: OFFICE,
      caseId: row.id,
      trigger: "inbound",
    });

    expect(result.outcome).toBe("paused");
    expect(outbound).toHaveLength(0);
    const events = await activity.list(OFFICE, row.id, result.turnId);
    expect(events.some((e) => e.type === "agent.paused")).toBe(true);
  });

  it("errors when tool budget is zero", async () => {
    const row = makeCase();
    const { agent } = makeAgent({
      cases: new Map([[row.id, row]]),
      budgets: { maxToolCalls: 0, maxLlmCalls: 3, maxTokens: 8000, wallClockMs: 30_000 },
    });

    const result = await agent.turn({
      officeId: OFFICE,
      caseId: row.id,
      trigger: "inbound",
    });

    expect(result.outcome).toBe("error");
    expect(result.reason).toBe("budget_exceeded");
  });

  it("binds pack tools onto ToolBus when packId is set", async () => {
    const row = makeCase();
    const invoked: string[] = [];
    const { agent, audit } = makeAgent({
      cases: new Map([[row.id, row]]),
      packId: "demo-pack",
      packHandlers: {
        enquiry_intake: async () => {
          invoked.push("enquiry_intake");
          return { workflow: "enquiry_intake", ok: true };
        },
        maintenance_note_create: async () => ({ ok: true }),
        arrears_soft_collect: async () => ({ ok: true }),
      },
    });

    const bound = await agent.bindPackToolsForOffice(OFFICE);
    expect(bound.packId).toBe("demo-pack");
    expect(bound.pack).toEqual(
      expect.arrayContaining([
        "enquiry_intake",
        "maintenance_note_create",
        "arrears_soft_collect",
      ]),
    );

    const result = await agent.turn({
      officeId: OFFICE,
      caseId: row.id,
      trigger: "inbound",
    });
    expect(result.outcome).toBe("grounded");

    const audits = await audit.list(OFFICE, row.id);
    expect(audits.some((a) => a.type === "pack.tools.bound")).toBe(true);

    // Pack tools remain invokable on the bus after the turn bind.
    const intake = await agent.tools.invoke("enquiry_intake", {
      officeId: OFFICE,
      subject: "Hello",
      body: "World",
    });
    expect(intake).toEqual({ workflow: "enquiry_intake", ok: true });
    expect(invoked).toContain("enquiry_intake");
  });

  it("leaves ToolBus foundation-only when no packId", async () => {
    const bound = await makeAgent({ packId: null }).agent.bindPackToolsForOffice(
      OFFICE,
    );
    expect(bound.packId).toBeNull();
    expect(bound.pack).toEqual([]);
    expect(bound.foundation).toHaveLength(5);
  });
});
