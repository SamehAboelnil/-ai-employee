import { createHash, randomUUID } from "node:crypto";
import type {
  AgentBudget,
  Citation,
  TurnInput,
  TurnResult,
} from "@ai-employee/foundation-contracts";
import type { ActivityWriter, AuditWriter } from "@ai-employee/foundation-audit";
import type { Retriever } from "@ai-employee/foundation-knowledge";
import type { LlmGateway } from "@ai-employee/foundation-llm";
import { BudgetTracker, DEFAULT_BUDGETS } from "./budgets.js";
import { ToolBus, type ToolHandler } from "./toolbus.js";

export type CaseState = {
  id: string;
  officeId: string;
  takenOverBy?: string | null;
  disclosureShownAt?: string | null;
  channel: string;
  customerRef: string;
  lastInbound?: string;
};

/** Opaque invoker packs use to call Foundation tools (send_channel, etc.). */
export type FoundationToolInvoker = {
  invoke(name: string, input: Record<string, unknown>): Promise<unknown>;
};

export type PackToolBindResult = {
  packId: string | null;
  foundation: string[];
  pack: string[];
};

/** Host-selected pack tool call for mid-turn routing (opaque to Foundation). */
export type PackToolRoute = {
  tool: string;
  input: Record<string, unknown>;
  reason?: string;
};

export type PackToolInvocation = {
  tool: string;
  result: unknown;
  reason?: string;
};

export type GenericAgentDeps = {
  retriever: Retriever;
  llm: LlmGateway;
  audit: AuditWriter;
  activity: ActivityWriter;
  loadCase: (officeId: string, caseId: string) => Promise<CaseState | null>;
  saveOutbound?: (args: {
    officeId: string;
    caseId: string;
    body: string;
    actor: string;
  }) => Promise<void>;
  markDisclosure?: (officeId: string, caseId: string) => Promise<void>;
  createInternalTask?: (args: {
    officeId: string;
    caseId?: string;
    title: string;
  }) => Promise<{ id?: string; title: string }>;
  /** When empty retrieve: refuse (default) or escalate to human. */
  emptyRetrievePolicy?: "refuse" | "escalate";
  budgets?: Partial<AgentBudget>;
  getChunk?: (
    officeId: string,
    chunkId: string,
  ) => Promise<Citation | null>;
  /**
   * Resolve the hired pack for an office employee (from Hire).
   * When set, pack tools are bound onto ToolBus for the turn.
   */
  resolveEmployeePackId?: (
    officeId: string,
  ) => Promise<string | null | undefined>;
  /**
   * Load opaque pack tool handlers for a packId.
   * Host/apps supply this via packs-boot — Foundation never imports verticals.
   */
  loadPackToolHandlers?: (args: {
    packId: string;
    officeId: string;
    foundationTools: FoundationToolInvoker;
  }) => Promise<Record<string, ToolHandler> | null | undefined>;
  /**
   * Select a bound pack tool mid-turn from inbound text (mock/CI path).
   * Host/apps supply via packs-boot — Foundation never imports verticals.
   * Return null to skip and continue cite-or-refuse.
   */
  routePackTool?: (args: {
    officeId: string;
    caseId: string;
    packId: string;
    query: string;
    channel?: string;
    customerRef?: string;
    availableTools: string[];
  }) => Promise<PackToolRoute | null | undefined>;
};

const DISCLOSURE =
  "Hi — I'm an AI employee. I'll answer from our knowledge base when I can.\n\n";

/**
 * Thin GenericAgent — not LangChain.
 * Loop: HITL check → bind pack tools → optional pack route/invoke →
 * search_kb → cite-or-refuse (or pack-handled reply) → draft → send.
 * Budgets enforced; ToolBus is the only tool surface (5 foundation + optional pack).
 */
export class GenericAgent {
  private budgets: AgentBudget;
  private toolBus: ToolBus;
  private emptyRetrievePolicy: "refuse" | "escalate";

  constructor(private deps: GenericAgentDeps) {
    this.budgets = { ...DEFAULT_BUDGETS, ...deps.budgets };
    this.emptyRetrievePolicy = deps.emptyRetrievePolicy ?? "refuse";
    this.toolBus = new ToolBus();

    this.toolBus.register("search_kb", async (input) => {
      return this.deps.retriever.search(
        String(input.officeId),
        String(input.query),
        { k: Number(input.k ?? 3) },
      );
    });

    this.toolBus.register("get_chunk", async (input) => {
      const officeId = String(input.officeId);
      const chunkId = String(input.chunkId);
      if (this.deps.getChunk) {
        return this.deps.getChunk(officeId, chunkId);
      }
      // Fallback: search by chunk id string (fixture/local).
      const hits = (await this.deps.retriever.search(officeId, chunkId, {
        k: 5,
      })) as Citation[];
      return hits.find((h) => h.chunkId === chunkId) ?? hits[0] ?? null;
    });

    this.toolBus.register("send_channel", async (input) => {
      const caseRow = await this.deps.loadCase(
        String(input.officeId),
        String(input.caseId),
      );
      if (caseRow?.takenOverBy) {
        throw new Error("HITL pause — send_channel blocked");
      }
      if (this.deps.saveOutbound) {
        await this.deps.saveOutbound({
          officeId: String(input.officeId),
          caseId: String(input.caseId),
          body: String(input.body),
          actor: "employee",
        });
      }
      return { ok: true };
    });

    this.toolBus.register("escalate_human", async (input) => {
      return {
        ok: true,
        reason: String(input.reason ?? "ungrounded"),
      };
    });

    this.toolBus.register("create_internal_task", async (input) => {
      const title = String(input.title);
      if (this.deps.createInternalTask) {
        return this.deps.createInternalTask({
          officeId: String(input.officeId),
          caseId: input.caseId ? String(input.caseId) : undefined,
          title,
        });
      }
      return { ok: true, title };
    });
  }

  /** Exposed for tests / ops introspection. */
  get tools(): ToolBus {
    return this.toolBus;
  }

  /**
   * Bind pack tools for the office employee's hired packId (if any).
   * Safe to call outside a full turn for smoke / ops introspection.
   */
  async bindPackToolsForOffice(officeId: string): Promise<PackToolBindResult> {
    this.toolBus.clearPackTools();
    const packId =
      (await this.deps.resolveEmployeePackId?.(officeId)) ?? null;

    if (packId && this.deps.loadPackToolHandlers) {
      const foundationTools: FoundationToolInvoker = {
        invoke: (name, input) => this.toolBus.invoke(name, input),
      };
      const handlers = await this.deps.loadPackToolHandlers({
        packId,
        officeId,
        foundationTools,
      });
      if (handlers) {
        for (const [name, handler] of Object.entries(handlers)) {
          this.toolBus.registerPack(name, handler);
        }
      }
    }

    return {
      packId,
      foundation: this.toolBus.listFoundation(),
      pack: this.toolBus.listPack(),
    };
  }

  async turn(input: TurnInput): Promise<TurnResult> {
    const turnId = randomUUID();
    const tracker = new BudgetTracker(this.budgets);

    const caseRow = await this.deps.loadCase(input.officeId, input.caseId);
    if (!caseRow) {
      return {
        turnId,
        outcome: "error",
        reason: "case_not_found",
      };
    }

    this.toolBus.setHooks({
      audit: this.deps.audit,
      activity: this.deps.activity,
      budgets: tracker,
      ctx: {
        officeId: input.officeId,
        caseId: input.caseId,
        turnId,
        actor: "employee",
      },
    });

    if (caseRow.takenOverBy) {
      await this.deps.activity.emit({
        officeId: input.officeId,
        caseId: input.caseId,
        turnId,
        type: "agent.paused",
        statusLine: "Paused — human takeover",
        payload: { actor: caseRow.takenOverBy },
      });
      return { turnId, outcome: "paused", reason: "hitl" };
    }

    // Bind hired pack tools onto ToolBus for this turn (opaque; host-supplied).
    const bound = await this.bindPackToolsForOffice(input.officeId);
    if (bound.packId && bound.pack.length > 0) {
      await this.deps.audit.append({
        officeId: input.officeId,
        caseId: input.caseId,
        actor: "employee",
        type: "pack.tools.bound",
        payload: {
          packId: bound.packId,
          tools: bound.pack,
        },
      });
    }

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.listening",
      statusLine: "Listening",
      payload: bound.packId
        ? { packId: bound.packId, packToolCount: bound.pack.length }
        : {},
    });

    const needsDisclosure = !caseRow.disclosureShownAt;
    if (needsDisclosure) {
      await this.deps.audit.append({
        officeId: input.officeId,
        caseId: input.caseId,
        actor: "employee",
        type: "disclosure.shown",
        payload: {},
      });
      await this.deps.markDisclosure?.(input.officeId, input.caseId);
    }

    const query = (caseRow.lastInbound ?? "").trim();
    if (!query) {
      return {
        turnId,
        outcome: "error",
        reason: "missing_inbound",
      };
    }

    // Mid-turn pack tool routing (host-supplied; mock/CI path).
    const packInvocation = await this.maybeInvokeRoutedPackTool({
      input,
      turnId,
      tracker,
      caseRow,
      query,
      bound,
    });
    const packToolsInvoked = packInvocation ? [packInvocation.tool] : undefined;

    // Mandatory search_kb before grounded answer
    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.retrieving",
      statusLine: "Retrieving handbook",
      payload: { queryHash: hashQuery(query) },
    });

    if (!tracker.canInvokeTool()) {
      return {
        turnId,
        outcome: "error",
        reason: "budget_exceeded",
        packToolsInvoked,
      };
    }

    let citations: Citation[];
    try {
      citations = (await this.toolBus.invoke("search_kb", {
        officeId: input.officeId,
        query,
        k: 3,
      })) as Citation[];
    } catch (err) {
      return {
        turnId,
        outcome: "error",
        reason:
          err instanceof Error && err.message.includes("Budget")
            ? "budget_exceeded"
            : "search_kb_failed",
        packToolsInvoked,
      };
    }

    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "retrieve.executed",
      payload: { hits: citations.map((c) => c.chunkId) },
    });

    // Optional deepen via get_chunk for top hit (counts against tool budget).
    if (citations[0] && tracker.canInvokeTool()) {
      try {
        const deepened = (await this.toolBus.invoke("get_chunk", {
          officeId: input.officeId,
          chunkId: citations[0].chunkId,
        })) as Citation | null;
        if (deepened) {
          citations = [
            deepened,
            ...citations.filter((c) => c.chunkId !== deepened.chunkId),
          ];
        }
      } catch {
        // Non-fatal — continue with search hits.
      }
    }

    // Empty hits: pack-handled reply, else refuse/escalate
    if (citations.length === 0) {
      if (packInvocation) {
        return this.packHandledTurn({
          input,
          turnId,
          tracker,
          query,
          needsDisclosure,
          packInvocation,
        });
      }
      if (this.emptyRetrievePolicy === "escalate") {
        return this.escalateTurn({
          input,
          turnId,
          tracker,
          query,
          reason: "empty_retrieve",
          needsDisclosure,
        });
      }
      return this.refuseTurn({
        input,
        turnId,
        tracker,
        query,
        reason: "empty_retrieve",
        needsDisclosure,
      });
    }

    if (!tracker.canInvokeLlm()) {
      return {
        turnId,
        outcome: "error",
        reason: "budget_exceeded",
        packToolsInvoked,
      };
    }

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.drafting",
      statusLine: "Drafting reply",
      payload: packInvocation ? { packTool: packInvocation.tool } : {},
    });
    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "tool.kb.cite",
      payload: {
        titles: citations.map((c) => c.title),
        anchors: citations.map((c) => c.anchor),
      },
    });

    const top = citations[0]!;
    const contextBlock = citations
      .slice(0, 3)
      .map(
        (c, i) =>
          `[${i + 1}] ${c.title}${c.anchor ? ` §${c.anchor}` : ""}\nEXCERPT: ${c.excerpt}`,
      )
      .join("\n\n");
    const packContext = packInvocation
      ? `\n\nPack tool ${packInvocation.tool} already ran this turn. Summarize handbook grounding; acknowledge the pack action briefly.\nPACK_RESULT: ${summarizePackResult(packInvocation.result)}`
      : "";

    const drafted = await this.deps.llm.complete({
      messages: [
        {
          role: "system",
          content:
            "Grounded answer only. Use the excerpts. If the excerpts do not support an answer, refuse.\n\n" +
            contextBlock +
            `\nCite: ${top.title}` +
            packContext,
        },
        { role: "user", content: query },
      ],
      maxTokens: Math.min(1024, this.budgets.maxTokens - tracker.tokensUsed),
    });
    tracker.recordLlm(
      (drafted.inputTokens ?? 0) + (drafted.outputTokens ?? 0),
    );

    const body = needsDisclosure
      ? DISCLOSURE + drafted.content
      : drafted.content;

    if (!tracker.canInvokeTool()) {
      return {
        turnId,
        outcome: "error",
        reason: "budget_exceeded",
        packToolsInvoked,
      };
    }

    await this.toolBus.invoke("send_channel", {
      officeId: input.officeId,
      caseId: input.caseId,
      body,
    });

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.grounded",
      statusLine: "Grounded",
      payload: {
        citationIds: citations.map((c) => c.chunkId),
        ...(packInvocation ? { packTool: packInvocation.tool } : {}),
      },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "answer.grounded",
      payload: {
        citationIds: citations.map((c) => c.chunkId),
        ...(packInvocation ? { packTool: packInvocation.tool } : {}),
      },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "message.outbound",
      payload: {
        outcome: "grounded",
        ...(packInvocation ? { packTool: packInvocation.tool } : {}),
      },
    });

    return {
      turnId,
      outcome: "grounded",
      replyBody: body,
      citationIds: citations.map((c) => c.chunkId),
      packToolsInvoked,
    };
  }

  /**
   * Host router picks an opaque pack tool; Foundation only invokes if bound.
   */
  private async maybeInvokeRoutedPackTool(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    caseRow: CaseState;
    query: string;
    bound: PackToolBindResult;
  }): Promise<PackToolInvocation | null> {
    const { input, turnId, tracker, caseRow, query, bound } = args;
    if (
      !bound.packId ||
      bound.pack.length === 0 ||
      !this.deps.routePackTool ||
      !tracker.canInvokeTool()
    ) {
      return null;
    }

    let route: PackToolRoute | null | undefined;
    try {
      route = await this.deps.routePackTool({
        officeId: input.officeId,
        caseId: input.caseId,
        packId: bound.packId,
        query,
        channel: caseRow.channel,
        customerRef: caseRow.customerRef,
        availableTools: bound.pack,
      });
    } catch {
      return null;
    }

    if (!route?.tool || !bound.pack.includes(route.tool)) {
      return null;
    }

    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "pack.tool.routed",
      payload: {
        packId: bound.packId,
        tool: route.tool,
        reason: route.reason ?? null,
      },
    });
    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.drafting",
      statusLine: `Using pack tool ${route.tool}`,
      payload: { packTool: route.tool, packId: bound.packId },
    });

    if (!tracker.canInvokeTool()) {
      return null;
    }

    try {
      const result = await this.toolBus.invoke(
        route.tool,
        route.input ?? {},
      );
      return { tool: route.tool, result, reason: route.reason };
    } catch {
      // Non-fatal — fall through to cite-or-refuse.
      return null;
    }
  }

  /** Reply after a pack tool ran when KB has no hits (mock/CI workflow path). */
  private async packHandledTurn(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    query: string;
    needsDisclosure: boolean;
    packInvocation: PackToolInvocation;
  }): Promise<TurnResult> {
    const { input, turnId, tracker, query, needsDisclosure, packInvocation } =
      args;
    const packToolsInvoked = [packInvocation.tool];

    if (!tracker.canInvokeLlm() || !tracker.canInvokeTool()) {
      return {
        turnId,
        outcome: "error",
        reason: "budget_exceeded",
        packToolsInvoked,
      };
    }

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.drafting",
      statusLine: "Drafting pack-tool reply",
      payload: { packTool: packInvocation.tool },
    });

    const drafted = await this.deps.llm.complete({
      messages: [
        {
          role: "system",
          content:
            `Pack tool ${packInvocation.tool} handled this turn. Draft a short customer acknowledgement.\n` +
            `PACK_RESULT: ${summarizePackResult(packInvocation.result)}`,
        },
        { role: "user", content: query },
      ],
      maxTokens: Math.min(512, this.budgets.maxTokens - tracker.tokensUsed),
    });
    tracker.recordLlm(
      (drafted.inputTokens ?? 0) + (drafted.outputTokens ?? 0),
    );

    const body = needsDisclosure
      ? DISCLOSURE + drafted.content
      : drafted.content;

    await this.toolBus.invoke("send_channel", {
      officeId: input.officeId,
      caseId: input.caseId,
      body,
    });

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.grounded",
      statusLine: "Pack tool handled",
      payload: { packTool: packInvocation.tool },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "answer.grounded",
      payload: {
        packTool: packInvocation.tool,
        reason: "pack_tool",
      },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "message.outbound",
      payload: { outcome: "grounded", packTool: packInvocation.tool },
    });

    return {
      turnId,
      outcome: "grounded",
      replyBody: body,
      citationIds: [],
      reason: "pack_tool",
      packToolsInvoked,
    };
  }

  private async refuseTurn(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    query: string;
    reason: string;
    needsDisclosure: boolean;
  }): Promise<TurnResult> {
    const { input, turnId, tracker, query, reason, needsDisclosure } = args;

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.refused",
      statusLine: "Refused — ungrounded",
      payload: { reason },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "answer.refused",
      payload: { reason },
    });

    if (!tracker.canInvokeLlm() || !tracker.canInvokeTool()) {
      return { turnId, outcome: "refused", reason: "budget_exceeded" };
    }

    const refused = await this.deps.llm.complete({
      messages: [
        { role: "system", content: "REFUSE — no knowledge hits" },
        { role: "user", content: query },
      ],
    });
    tracker.recordLlm(
      (refused.inputTokens ?? 0) + (refused.outputTokens ?? 0),
    );

    const body = needsDisclosure
      ? DISCLOSURE + refused.content
      : refused.content;

    await this.toolBus.invoke("send_channel", {
      officeId: input.officeId,
      caseId: input.caseId,
      body,
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "message.outbound",
      payload: { outcome: "refused" },
    });

    return {
      turnId,
      outcome: "refused",
      replyBody: body,
      reason,
    };
  }

  private async escalateTurn(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    query: string;
    reason: string;
    needsDisclosure: boolean;
  }): Promise<TurnResult> {
    const { input, turnId, tracker, query, reason, needsDisclosure } = args;

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.escalating",
      statusLine: "Escalating",
      payload: { reason },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "answer.refused",
      payload: { reason, escalated: true },
    });

    if (tracker.canInvokeTool()) {
      await this.toolBus.invoke("escalate_human", {
        officeId: input.officeId,
        caseId: input.caseId,
        reason,
      });
    }
    if (tracker.canInvokeTool()) {
      await this.toolBus.invoke("create_internal_task", {
        officeId: input.officeId,
        caseId: input.caseId,
        title: `Escalate: ${query.slice(0, 80)}`,
      });
    }

    const notice =
      "I've escalated this to a human teammate who will follow up shortly.";
    const body = needsDisclosure ? DISCLOSURE + notice : notice;

    if (tracker.canInvokeTool()) {
      await this.toolBus.invoke("send_channel", {
        officeId: input.officeId,
        caseId: input.caseId,
        body,
      });
      await this.deps.audit.append({
        officeId: input.officeId,
        caseId: input.caseId,
        actor: "employee",
        type: "message.outbound",
        payload: { outcome: "escalated" },
      });
    }

    return {
      turnId,
      outcome: "escalated",
      replyBody: body,
      reason,
    };
  }
}

function hashQuery(query: string): string {
  return createHash("sha256").update(query).digest("hex").slice(0, 12);
}

/** Compact pack result for mock LLM context — no vertical types. */
function summarizePackResult(result: unknown): string {
  if (result == null) return "ok";
  try {
    const text = JSON.stringify(result);
    return text.length > 600 ? `${text.slice(0, 600)}…` : text;
  } catch {
    return String(result);
  }
}
