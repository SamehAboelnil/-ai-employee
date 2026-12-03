import { randomUUID } from "node:crypto";
import { GenericAgent } from "@ai-employee/foundation-agent";
import {
  MemoryActivityWriter,
  MemoryAuditWriter,
} from "@ai-employee/foundation-audit";
import { PortalChannelAdapter } from "@ai-employee/foundation-channels";
import { createLlmGateway } from "@ai-employee/foundation-llm";
import { createChatRetriever } from "./knowledge-runtime.js";
import { store } from "./store.js";

export const audit = new MemoryAuditWriter();
export const activity = new MemoryActivityWriter();
export const portalChannel = new PortalChannelAdapter();
/** Fixture by default; set KB_MODE=vector to use ingest/pgvector Retriever. */
export const retriever = createChatRetriever();
export const llm = createLlmGateway();

const emptyRetrievePolicy =
  process.env.AGENT_EMPTY_RETRIEVE_POLICY === "escalate"
    ? "escalate"
    : "refuse";

export const agent = new GenericAgent({
  retriever,
  llm,
  audit,
  activity,
  emptyRetrievePolicy,
  budgets: {
    maxToolCalls: Number(process.env.AGENT_MAX_TOOL_CALLS ?? 6),
    maxLlmCalls: Number(process.env.AGENT_MAX_LLM_CALLS ?? 3),
    maxTokens: Number(process.env.AGENT_MAX_TOKENS ?? 8000),
    wallClockMs: Number(process.env.AGENT_WALL_CLOCK_MS ?? 30_000),
  },
  loadCase: async (officeId, caseId) => store.loadCase(officeId, caseId),
  saveOutbound: async ({ officeId, caseId, body, actor }) => {
    store.addMessage({
      officeId,
      caseId,
      direction: "outbound",
      channel: "portal",
      body,
      actor,
    });
    await portalChannel.send(officeId, "portal-customer", { body });
  },
  markDisclosure: async (officeId, caseId) => {
    store.markDisclosure(officeId, caseId);
  },
  createInternalTask: async ({ officeId, caseId, title }) => {
    return store.createInternalTask({
      id: randomUUID(),
      officeId,
      caseId,
      title,
    });
  },
});
