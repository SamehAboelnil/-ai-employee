import { GenericAgent } from "@ai-employee/foundation-agent";
import {
  MemoryActivityWriter,
  MemoryAuditWriter,
} from "@ai-employee/foundation-audit";
import { PortalChannelAdapter } from "@ai-employee/foundation-channels";
import { FixtureRetriever } from "@ai-employee/foundation-knowledge";
import { createLlmGateway } from "@ai-employee/foundation-llm";
import { store } from "./store.js";

export const audit = new MemoryAuditWriter();
export const activity = new MemoryActivityWriter();
export const portalChannel = new PortalChannelAdapter();
export const retriever = new FixtureRetriever();
export const llm = createLlmGateway();

export const agent = new GenericAgent({
  retriever,
  llm,
  audit,
  activity,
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
});
