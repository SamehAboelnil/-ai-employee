import { createHash, randomUUID } from "node:crypto";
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
import { BudgetTracker, DEFAULT_BUDGETS } from "./budgets.js";
import { ToolBus } from "./toolbus.js";

export type CaseState = {
  id: string;
  officeId: string;
  takenOverBy?: string | null;
  disclosureShownAt?: string | null;
  channel: string;
  customerRef: string;
  lastInbound?: string;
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
};

const DISCLOSURE =
  "Hi — I'm an AI employee. I'll answer from our knowledge base when I can.\n\n";

/**
 * Thin GenericAgent — not LangChain.
 * Loop: HITL check → search_kb → cite-or-refuse → draft → send.
 * Budgets enforced; ToolBus is the only tool surface.
 */
export class GenericAgent {
  private budgets: AgentBudget;
  private toolBus: ToolBus;
  private emptyRetrievePolicy: "refuse" | "escalate";

  constructor(private deps: GenericAgentDeps) {
    this.budgets = { ...DEFAULT_BUDGETS, ...deps.budgets };
    this.emptyRetrievePolicy = deps.emptyRetrievePolicy ?? "refuse";
    this.toolBus = new ToolBus();
    // PackRegistration registry — empty unless an app/pack called registerPack.
    void loadPacks();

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

    const query = (caseRow.lastInbound ?? "").trim();
    if (!query) {
      return {
        turnId,
        outcome: "error",
        reason: "missing_inbound",
      };
    }

    // 4. Mandatory search_kb before answer
    await this.deps.activity.emit({
      officeId: input.officeId,
      caseId: input.caseId,
      turnId,
      type: "agent.retrieving",
      statusLine: "Retrieving handbook",
      payload: { queryHash: hashQuery(query) },
    });

    if (!tracker.canInvokeTool()) {
      return { turnId, outcome: "error", reason: "budget_exceeded" };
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

    // 5. Empty / unusable hits → refuse or escalate
    if (citations.length === 0) {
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

    const top = citations[0]!;
    const contextBlock = citations
      .slice(0, 3)
      .map(
        (c, i) =>
          `[${i + 1}] ${c.title}${c.anchor ? ` §${c.anchor}` : ""}\nEXCERPT: ${c.excerpt}`,
      )
      .join("\n\n");

    const drafted = await this.deps.llm.complete({
      messages: [
        {
          role: "system",
          content:
            "Grounded answer only. Use the excerpts. If the excerpts do not support an answer, refuse.\n\n" +
            contextBlock +
            `\nCite: ${top.title}`,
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
      return { turnId, outcome: "error", reason: "budget_exceeded" };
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
