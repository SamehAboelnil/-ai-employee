import { createHash, randomUUID } from "node:crypto";
import type {
  AgentBudget,
  Citation,
  EscalationReason,
  OfficeWorkflow,
  PackToolSpec,
  TurnInput,
  TurnResult,
} from "@ai-employee/foundation-contracts";
import {
  getPack,
  isCustomerEscalateRequest,
  normalizeEscalationReason,
} from "@ai-employee/foundation-contracts";
import type { ActivityWriter, AuditWriter } from "@ai-employee/foundation-audit";
import type { Retriever } from "@ai-employee/foundation-knowledge";
import type { LlmGateway, LlmToolSpec } from "@ai-employee/foundation-llm";
import {
  prepareInboundForLlm,
  withInboundSystemGuard,
  type PrepareInboundResult,
} from "@ai-employee/foundation-trust";
import { BudgetTracker, DEFAULT_BUDGETS } from "./budgets.js";
import { ToolBus, type ToolHandler } from "./toolbus.js";
import {
  runOfficeWorkflow,
  selectMatchingWorkflow,
} from "./workflow-runtime.js";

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
  /**
   * Fallback when empty retrieve and no per-office resolver.
   * Prefer {@link resolveEmptyRetrievePolicy} so Hire can flip without restart.
   */
  emptyRetrievePolicy?: "refuse" | "escalate";
  /**
   * Per-turn empty-retrieve policy (Hire/office config). Env/ctor is fallback only.
   */
  resolveEmptyRetrievePolicy?: (
    officeId: string,
  ) => Promise<"refuse" | "escalate"> | "refuse" | "escalate";
  /**
   * AE-61 option A: soft escalate also opens HITL pause so Live lights up.
   * Host wires store.takeover + audit `hitl.takeover` (reason from taxonomy).
   * Called from `escalate_human` after outbound so send_channel is not blocked.
   */
  openHitlPause?: (args: {
    officeId: string;
    caseId: string;
    actor: string;
    reason: EscalationReason;
  }) => Promise<void>;
  /**
   * When false, soft escalate stays non-pausing (option B inbox path).
   * Default true when `openHitlPause` is provided.
   */
  softEscalateOpensHitl?: boolean;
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
   * Used when `llm.supportsNativeTools` is false (MockLlmGateway).
   * Host/apps supply via packs-boot — Foundation never imports verticals.
   * Return null to skip and continue cite-or-refuse.
   * When Bedrock native tool_use is available, GenericAgent prefers that
   * and does not call this router.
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
  /**
   * Office-bound configurable workflows (Admin CRUD). When set, GenericAgent
   * matches pre_retrieve / empty_retrieve playbooks before default paths.
   */
  listOfficeWorkflows?: (
    officeId: string,
  ) => Promise<OfficeWorkflow[]> | OfficeWorkflow[];
  /** Display name for {{employee}} in workflow message templates. */
  resolveEmployeeName?: (
    officeId: string,
  ) => Promise<string | undefined> | string | undefined;
};

const DISCLOSURE =
  "Hi — I'm an AI employee. I'll answer from our knowledge base when I can.\n\n";

/**
 * Thin GenericAgent — not LangChain.
 * Loop: HITL check → bind pack tools → optional office workflow (pre_retrieve) →
 * optional pack route/invoke (Bedrock native tool_use when `llm.supportsNativeTools`,
 * else host routePackTool) → search_kb → empty_retrieve workflow or cite-or-refuse
 * (or pack-handled reply) → draft → send.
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
      const officeId = String(input.officeId);
      const caseId = String(input.caseId);
      const reason = normalizeEscalationReason(
        input.reason ? String(input.reason) : "other",
      );
      const openHitl =
        this.deps.softEscalateOpensHitl ?? Boolean(this.deps.openHitlPause);
      if (openHitl && this.deps.openHitlPause) {
        const row = await this.deps.loadCase(officeId, caseId);
        if (row && !row.takenOverBy) {
          await this.deps.openHitlPause({
            officeId,
            caseId,
            actor: "escalate-hitl",
            reason,
          });
        }
      }
      return { ok: true, reason };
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

  /** Hire/office policy wins; ctor/env emptyRetrievePolicy is fallback only. */
  private async resolveEmptyRetrievePolicy(
    officeId: string,
  ): Promise<"refuse" | "escalate"> {
    if (this.deps.resolveEmptyRetrievePolicy) {
      return this.deps.resolveEmptyRetrievePolicy(officeId);
    }
    return this.emptyRetrievePolicy;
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

    const inboundText = caseRow.lastInbound?.trim() ?? "";
    // Customer request-to-escalate (Chat CTA follow-up or utterance) — before KB.
    if (inboundText && isCustomerEscalateRequest(inboundText)) {
      const needsDisclosure = !caseRow.disclosureShownAt;
      if (needsDisclosure && this.deps.markDisclosure) {
        await this.deps.markDisclosure(input.officeId, input.caseId);
        await this.deps.audit.append({
          officeId: input.officeId,
          caseId: input.caseId,
          actor: "employee",
          type: "disclosure.shown",
          payload: {},
        });
      }
      return this.escalateTurn({
        input,
        turnId,
        tracker,
        query: inboundText,
        reason: "customer_requested",
        needsDisclosure,
      });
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

    const inbound = prepareInboundForLlm(caseRow.lastInbound ?? "");
    const query = inbound.text;
    if (!query) {
      return {
        turnId,
        outcome: "error",
        reason: "missing_inbound",
      };
    }

    if (inbound.signals.length > 0 || inbound.capped) {
      await this.deps.audit.append({
        officeId: input.officeId,
        caseId: input.caseId,
        actor: "employee",
        type: "inbound.prepared",
        payload: {
          signals: inbound.signals,
          capped: inbound.capped,
          chars: query.length,
        },
      });
    }

    // Office workflows (pre_retrieve): keyword / channel / after-hours playbooks.
    const preWorkflow = await this.maybeRunOfficeWorkflow({
      input,
      turnId,
      tracker,
      caseRow,
      query,
      phase: "pre_retrieve",
      packId: bound.packId,
      needsDisclosure,
    });
    if (preWorkflow?.terminal) {
      return {
        ...preWorkflow.terminal,
        packToolsInvoked: preWorkflow.packToolsInvoked,
      };
    }

    // Mid-turn pack tool routing (host-supplied; mock/CI path).
    const packInvocation = await this.maybeInvokeRoutedPackTool({
      input,
      turnId,
      tracker,
      caseRow,
      query,
      inbound,
      bound,
    });
    const packToolsInvoked = [
      ...(preWorkflow?.packToolsInvoked ?? []),
      ...(packInvocation ? [packInvocation.tool] : []),
    ];
    const packToolsInvokedOrUndef =
      packToolsInvoked.length > 0 ? packToolsInvoked : undefined;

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
        packToolsInvoked: packToolsInvokedOrUndef,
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
        packToolsInvoked: packToolsInvokedOrUndef,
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

    // Empty hits: office empty_retrieve workflow, pack-handled reply, else refuse/escalate
    if (citations.length === 0) {
      const emptyWorkflow = await this.maybeRunOfficeWorkflow({
        input,
        turnId,
        tracker,
        caseRow,
        query,
        phase: "empty_retrieve",
        packId: bound.packId,
        needsDisclosure,
      });
      if (emptyWorkflow?.terminal) {
        return {
          ...emptyWorkflow.terminal,
          packToolsInvoked: [
            ...(packToolsInvokedOrUndef ?? []),
            ...(emptyWorkflow.packToolsInvoked ?? []),
          ],
        };
      }
      if (packInvocation) {
        return this.packHandledTurn({
          input,
          turnId,
          tracker,
          query,
          inbound,
          needsDisclosure,
          packInvocation,
        });
      }
      const emptyPolicy = await this.resolveEmptyRetrievePolicy(
        input.officeId,
      );
      if (emptyPolicy === "escalate") {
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
        inbound,
        reason: "empty_retrieve",
        needsDisclosure,
      });
    }

    if (!tracker.canInvokeLlm()) {
      return {
        turnId,
        outcome: "error",
        reason: "budget_exceeded",
        packToolsInvoked: packToolsInvokedOrUndef,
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
          content: withInboundSystemGuard(
            "Grounded answer only. Use the excerpts. If the excerpts do not support an answer, refuse.\n\n" +
              contextBlock +
              `\nCite: ${top.title}` +
              packContext,
          ),
        },
        { role: "user", content: inbound.llmUserContent },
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
        packToolsInvoked: packToolsInvokedOrUndef,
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
      packToolsInvoked: packToolsInvokedOrUndef,
    };
  }

  private async maybeRunOfficeWorkflow(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    caseRow: CaseState;
    query: string;
    phase: "pre_retrieve" | "empty_retrieve";
    packId: string | null;
    needsDisclosure: boolean;
  }) {
    if (!this.deps.listOfficeWorkflows) return null;
    let workflows: OfficeWorkflow[];
    try {
      workflows = await this.deps.listOfficeWorkflows(args.input.officeId);
    } catch {
      return null;
    }
    const matched = selectMatchingWorkflow(
      workflows,
      {
        officeId: args.input.officeId,
        caseId: args.input.caseId,
        channel: args.caseRow.channel,
        query: args.query,
        packId: args.packId,
      },
      args.phase,
    );
    if (!matched) return null;

    let employeeName: string | undefined;
    try {
      employeeName = this.deps.resolveEmployeeName
        ? await this.deps.resolveEmployeeName(args.input.officeId)
        : undefined;
    } catch {
      employeeName = undefined;
    }

    return runOfficeWorkflow({
      workflow: matched,
      ctx: {
        officeId: args.input.officeId,
        caseId: args.input.caseId,
        channel: args.caseRow.channel,
        query: args.query,
        packId: args.packId,
      },
      turnId: args.turnId,
      needsDisclosure: args.needsDisclosure,
      disclosurePrefix: DISCLOSURE,
      deps: {
        toolBus: this.toolBus,
        audit: this.deps.audit,
        activity: this.deps.activity,
        budgets: args.tracker,
        openHitlPause: this.deps.openHitlPause,
        softEscalateOpensHitl: this.deps.softEscalateOpensHitl,
        employeeName,
      },
    });
  }

  /**
   * Mid-turn pack tool selection:
   * - Bedrock (`llm.supportsNativeTools`): Converse tool_use over bound pack specs
   * - Mock/CI: host `routePackTool` keyword heuristics
   * Foundation only invokes tools that are already bound on ToolBus.
   */
  private async maybeInvokeRoutedPackTool(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    caseRow: CaseState;
    query: string;
    inbound: PrepareInboundResult;
    bound: PackToolBindResult;
  }): Promise<PackToolInvocation | null> {
    const { bound, tracker } = args;
    if (!bound.packId || bound.pack.length === 0 || !tracker.canInvokeTool()) {
      return null;
    }

    if (this.deps.llm.supportsNativeTools) {
      return this.maybeInvokeNativePackTool(args);
    }

    return this.maybeInvokeHostRoutedPackTool(args);
  }

  /** Bedrock/Claude native tool_use over bound pack tool specs from the registry. */
  private async maybeInvokeNativePackTool(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    caseRow: CaseState;
    query: string;
    inbound: PrepareInboundResult;
    bound: PackToolBindResult;
  }): Promise<PackToolInvocation | null> {
    const { input, turnId, tracker, caseRow, query, inbound, bound } = args;
    if (!bound.packId || !tracker.canInvokeLlm()) return null;

    const tools = packToolsForLlm(bound.packId, bound.pack);
    if (tools.length === 0) return null;

    let toolCalls;
    try {
      const routed = await this.deps.llm.complete({
        messages: [
          {
            role: "system",
            content: withInboundSystemGuard(
              "You may call at most one office workflow tool when the customer message clearly needs it. " +
                "Do not call tools for handbook/FAQ/policy questions — leave those for knowledge retrieval. " +
                "When calling a tool, include officeId, caseId, channel, and customerRef from context in the input when relevant.\n" +
                `officeId=${input.officeId}\n` +
                `caseId=${input.caseId}\n` +
                `channel=${caseRow.channel}\n` +
                `customerRef=${caseRow.customerRef}`,
            ),
          },
          { role: "user", content: inbound.llmUserContent },
        ],
        tools,
        toolChoice: "auto",
        maxTokens: Math.min(512, this.budgets.maxTokens - tracker.tokensUsed),
      });
      tracker.recordLlm(
        (routed.inputTokens ?? 0) + (routed.outputTokens ?? 0),
      );
      toolCalls = routed.toolCalls;
    } catch {
      return null;
    }

    const call = toolCalls?.[0];
    if (!call?.name || !bound.pack.includes(call.name)) {
      return null;
    }

    const mergedInput = mergeNativePackToolInput({
      modelInput: call.input ?? {},
      officeId: input.officeId,
      caseId: input.caseId,
      channel: caseRow.channel,
      customerRef: caseRow.customerRef,
      query,
    });

    return this.invokeRoutedPackTool({
      input,
      turnId,
      tracker,
      packId: bound.packId,
      tool: call.name,
      toolInput: mergedInput,
      reason: "bedrock_tool_use",
    });
  }

  /** Host keyword router (mock/CI) — vertical heuristics stay in packs-boot, not foundation-*. */
  private async maybeInvokeHostRoutedPackTool(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    caseRow: CaseState;
    query: string;
    bound: PackToolBindResult;
  }): Promise<PackToolInvocation | null> {
    const { input, turnId, tracker, caseRow, query, bound } = args;
    if (!bound.packId || !this.deps.routePackTool) {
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

    return this.invokeRoutedPackTool({
      input,
      turnId,
      tracker,
      packId: bound.packId,
      tool: route.tool,
      toolInput: route.input ?? {},
      reason: route.reason ?? "host_route",
    });
  }

  private async invokeRoutedPackTool(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    packId: string;
    tool: string;
    toolInput: Record<string, unknown>;
    reason: string;
  }): Promise<PackToolInvocation | null> {
    const { input, turnId, tracker, packId, tool, toolInput, reason } = args;

    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "pack.tool.routed",
      payload: {
        packId,
        tool,
        reason,
      },
    });
    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.drafting",
      statusLine: `Using pack tool ${tool}`,
      payload: { packTool: tool, packId, reason },
    });

    if (!tracker.canInvokeTool()) {
      return null;
    }

    try {
      const result = await this.toolBus.invoke(tool, toolInput);
      return { tool, result, reason };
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
    inbound: PrepareInboundResult;
    needsDisclosure: boolean;
    packInvocation: PackToolInvocation;
  }): Promise<TurnResult> {
    const {
      input,
      turnId,
      tracker,
      inbound,
      needsDisclosure,
      packInvocation,
    } = args;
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
          content: withInboundSystemGuard(
            `Pack tool ${packInvocation.tool} handled this turn. Draft a short customer acknowledgement.\n` +
              `PACK_RESULT: ${summarizePackResult(packInvocation.result)}`,
          ),
        },
        { role: "user", content: inbound.llmUserContent },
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
    inbound: PrepareInboundResult;
    reason: string;
    needsDisclosure: boolean;
  }): Promise<TurnResult> {
    const { input, turnId, tracker, inbound, reason, needsDisclosure } = args;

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
        {
          role: "system",
          content: withInboundSystemGuard("REFUSE — no knowledge hits"),
        },
        { role: "user", content: inbound.llmUserContent },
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

  /**
   * Soft-escalate a case (customer Chat CTA or host). Opens HITL when option A
   * is wired via `openHitlPause`.
   */
  async requestEscalate(args: {
    officeId: string;
    caseId: string;
    reason?: EscalationReason | string;
    query?: string;
  }): Promise<TurnResult> {
    const turnId = randomUUID();
    const tracker = new BudgetTracker(this.budgets);
    const caseRow = await this.deps.loadCase(args.officeId, args.caseId);
    if (!caseRow) {
      return { turnId, outcome: "error", reason: "case_not_found" };
    }
    if (caseRow.takenOverBy) {
      return { turnId, outcome: "paused", reason: "hitl" };
    }

    this.toolBus.setHooks({
      audit: this.deps.audit,
      activity: this.deps.activity,
      budgets: tracker,
      ctx: {
        officeId: args.officeId,
        caseId: args.caseId,
        turnId,
        actor: "employee",
      },
    });

    const needsDisclosure = !caseRow.disclosureShownAt;
    if (needsDisclosure && this.deps.markDisclosure) {
      await this.deps.markDisclosure(args.officeId, args.caseId);
      await this.deps.audit.append({
        officeId: args.officeId,
        caseId: args.caseId,
        actor: "employee",
        type: "disclosure.shown",
        payload: {},
      });
    }

    return this.escalateTurn({
      input: {
        officeId: args.officeId,
        caseId: args.caseId,
        trigger: "inbound",
      },
      turnId,
      tracker,
      query: args.query ?? caseRow.lastInbound ?? "customer escalate request",
      reason: normalizeEscalationReason(args.reason ?? "customer_requested"),
      needsDisclosure,
    });
  }

  private async escalateTurn(args: {
    input: TurnInput;
    turnId: string;
    tracker: BudgetTracker;
    query: string;
    reason: string;
    needsDisclosure: boolean;
  }): Promise<TurnResult> {
    const { input, turnId, tracker, query, needsDisclosure } = args;
    const reason = normalizeEscalationReason(args.reason);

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
      type: "answer.escalated",
      payload: { reason, escalated: true },
    });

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

    // Send customer notice before escalate_human so option-A HITL pause
    // does not block send_channel (same order as pack hardship outbound).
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
        payload: { outcome: "escalated", reason },
      });
    }

    if (tracker.canInvokeTool()) {
      await this.toolBus.invoke("escalate_human", {
        officeId: input.officeId,
        caseId: input.caseId,
        reason,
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

/**
 * Map registry PackToolSpec → LlmToolSpec for Bedrock toolConfig.
 * Uses getPack (opaque registry) — no vertical imports under foundation-*.
 */
function packToolsForLlm(
  packId: string,
  boundNames: string[],
): LlmToolSpec[] {
  const available = new Set(boundNames);
  const registered = getPack(packId)?.tools ?? [];
  const fromRegistry = registered.filter((t) => available.has(t.name));
  const specs: PackToolSpec[] =
    fromRegistry.length > 0
      ? fromRegistry
      : boundNames.map((name) => ({
          name,
          description: `Pack tool ${name}`,
        }));

  return specs.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema ?? {
      type: "object",
      properties: {},
      additionalProperties: true,
    },
  }));
}

/**
 * Host-forced turn ids overlay model tool_use input so pack handlers always
 * see the active office/case even if the model omits them.
 */
function mergeNativePackToolInput(args: {
  modelInput: Record<string, unknown>;
  officeId: string;
  caseId: string;
  channel: string;
  customerRef: string;
  query: string;
}): Record<string, unknown> {
  const { modelInput, officeId, caseId, channel, customerRef, query } = args;
  return {
    ...modelInput,
    officeId,
    caseId:
      typeof modelInput.caseId === "string" && modelInput.caseId
        ? modelInput.caseId
        : caseId,
    channel:
      typeof modelInput.channel === "string" && modelInput.channel
        ? modelInput.channel
        : channel,
    customerRef:
      typeof modelInput.customerRef === "string" && modelInput.customerRef
        ? modelInput.customerRef
        : customerRef,
    // Common pack fields when the model only supplies a free-text body.
    ...(typeof modelInput.body !== "string" &&
    typeof modelInput.inboundText !== "string" &&
    typeof modelInput.subject !== "string"
      ? { body: query, inboundText: query }
      : {}),
  };
}
