import { randomUUID } from "node:crypto";
import type {
  AgentBudget,
  Citation,
  TurnInput,
  TurnResult,
} from "@ai-employee/foundation-contracts";
import { loadPacks } from "@ai-employee/foundation-contracts";
import type { ActivityWriter, AuditWriter } from "@ai-employee/foundation-audit";
import type { Retriever } from "@ai-employee/foundation-knowledge";
import type { LlmGateway } from "@ai-employee/foundation-llm";
import { ToolBus } from "./toolbus.js";

export type CaseState = {
  id: string;
  officeId: string;
  takenOverBy?: string | null;
  disclosureShownAt?: string | null;
  channel: string;
  customerRef: string;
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
  budgets?: Partial<AgentBudget>;
};

const DEFAULT_BUDGETS: AgentBudget = {
  maxToolCalls: 6,
  maxLlmCalls: 3,
  maxTokens: 8000,
  wallClockMs: 30_000,
};

/**
 * Thin GenericAgent — not LangChain.
 * Loop: HITL check → search_kb → cite-or-refuse → draft → send.
 */
export class GenericAgent {
  private budgets: AgentBudget;
  private toolBus: ToolBus;

  constructor(private deps: GenericAgentDeps) {
    this.budgets = { ...DEFAULT_BUDGETS, ...deps.budgets };
    this.toolBus = new ToolBus();
    // PackRegistration loads zero packs in M0
    void loadPacks();

    this.toolBus.register("search_kb", async (input) => {
      const officeId = String(input.officeId ?? "");
      const query = String(input.query ?? "");
      return this.deps.retriever.search(officeId, query, {
        k: Number(input.k ?? 3),
      });
    });

    this.toolBus.register("get_chunk", async (input) => {
      const hits = (await this.deps.retriever.search(
        String(input.officeId ?? ""),
        String(input.chunkId ?? ""),
        { k: 1 },
      )) as Citation[];
      return hits[0] ?? null;
    });

    this.toolBus.register("send_channel", async (input) => {
      if (this.deps.saveOutbound) {
        await this.deps.saveOutbound({
          officeId: String(input.officeId ?? ""),
          caseId: String(input.caseId ?? ""),
          body: String(input.body ?? ""),
          actor: "employee",
        });
      }
      return { ok: true };
    });

    this.toolBus.register("escalate_human", async () => ({ ok: true }));
    this.toolBus.register("create_internal_task", async (input) => ({
      ok: true,
      title: String(input.title ?? "follow-up"),
    }));
  }

  async turn(input: TurnInput): Promise<TurnResult> {
    const turnId = randomUUID();
    const started = Date.now();
    let toolCalls = 0;
    let llmCalls = 0;

    const caseRow = await this.deps.loadCase(input.officeId, input.caseId);
    if (!caseRow) {
      return {
        turnId,
        outcome: "error",
        reason: "case_not_found",
      };
    }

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

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.listening",
      statusLine: "Listening",
      payload: {},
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

    // Mandatory search_kb before answer
    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.retrieving",
      statusLine: "Retrieving handbook",
      payload: {},
    });

    const query = String(
      (caseRow as CaseState & { lastInbound?: string }).lastInbound ??
        "office hours support",
    );

    toolCalls++;
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "tool.requested",
      payload: { tool: "search_kb", query },
    });

    const citations = (await this.toolBus.invoke("search_kb", {
      officeId: input.officeId,
      query,
      k: 3,
    })) as Citation[];

    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "tool.completed",
      payload: { tool: "search_kb", hits: citations.length },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "retrieve.executed",
      payload: { hits: citations.map((c) => c.chunkId) },
    });
    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "tool.kb.retrieve",
      payload: { hits: citations.length, chunkIds: citations.map((c) => c.chunkId) },
    });

    if (citations.length === 0) {
      await this.deps.activity.emit({
        officeId: input.officeId,
        caseId: input.caseId,
        turnId,
        type: "agent.refused",
        statusLine: "Refused — ungrounded",
        payload: { reason: "empty_retrieve" },
      });
      await this.deps.audit.append({
        officeId: input.officeId,
        caseId: input.caseId,
        actor: "employee",
        type: "answer.refused",
        payload: { reason: "empty_retrieve" },
      });

      llmCalls++;
      const refused = await this.deps.llm.complete({
        messages: [
          { role: "system", content: "REFUSE — no knowledge hits" },
          { role: "user", content: query },
        ],
      });

      toolCalls++;
      await this.toolBus.invoke("send_channel", {
        officeId: input.officeId,
        caseId: input.caseId,
        body: refused.content,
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
        replyBody: refused.content,
        reason: "empty_retrieve",
      };
    }

    if (
      toolCalls > this.budgets.maxToolCalls ||
      llmCalls >= this.budgets.maxLlmCalls ||
      Date.now() - started > this.budgets.wallClockMs
    ) {
      return { turnId, outcome: "error", reason: "budget_exceeded" };
    }

    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.drafting",
      statusLine: "Drafting reply",
      payload: {},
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

    llmCalls++;
    const top = citations[0]!;
    const drafted = await this.deps.llm.complete({
      messages: [
        {
          role: "system",
          content: `Grounded answer only. EXCERPT: ${top.excerpt}\nCite: ${top.title}`,
        },
        { role: "user", content: query },
      ],
      maxTokens: this.budgets.maxTokens,
    });

    const disclosure =
      "Hi — I'm an AI employee. I'll answer from our knowledge base when I can.\n\n";
    const body = needsDisclosure
      ? disclosure + drafted.content
      : drafted.content;

    toolCalls++;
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
      payload: { citationIds: citations.map((c) => c.chunkId) },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "answer.grounded",
      payload: { citationIds: citations.map((c) => c.chunkId) },
    });
    await this.deps.audit.append({
      officeId: input.officeId,
      caseId: input.caseId,
      actor: "employee",
      type: "message.outbound",
      payload: { outcome: "grounded" },
    });

    return {
      turnId,
      outcome: "grounded",
      replyBody: body,
      citationIds: citations.map((c) => c.chunkId),
    };
  }
}
