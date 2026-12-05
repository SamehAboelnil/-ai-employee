import { randomUUID } from "node:crypto";
import { GenericAgent } from "@ai-employee/foundation-agent";
import {
  createAuditWriters,
  type ActivityWriter,
  type AuditWriter,
} from "@ai-employee/foundation-audit";
import {
  createChannelRegistry,
  type ChannelRegistry,
} from "@ai-employee/foundation-channels";
import { createLlmGateway } from "@ai-employee/foundation-llm";
import {
  InMemoryCostMeter,
  type CostMeter,
} from "@ai-employee/foundation-trust";
import {
  loadPackToolHandlers,
  registerEnabledPacks,
  routePackToolTurn,
} from "@ai-employee/packs-boot";
import { createCostMeter } from "./cost-meter-runtime.js";
import { createChatRetriever } from "./knowledge-runtime.js";
import { hitlHumanLabel } from "./live-case-clarity.js";
import { enqueueChannelSend } from "./outbox-runtime.js";
import {
  createRuntimeStore,
  setStore,
  store,
  type PersistenceMode,
} from "./store.js";
import { envEmptyRetrieveFallback } from "./store-types.js";

const bootWriters = createAuditWriters({ mode: "memory" });
export let audit: AuditWriter = bootWriters.audit;
export let activity: ActivityWriter = bootWriters.activity;
export let persistenceMode: PersistenceMode = "memory";
export let channels: ChannelRegistry = createChannelRegistry({
  defaultOfficeId: store.demo.officeId,
});
export let portalChannel: NonNullable<ChannelRegistry["portal"]> =
  channels.portal!;
/** Fixture by default; set KB_MODE=vector to use ingest/pgvector Retriever. */
export const retriever = createChatRetriever();

/** Shared per-office cost meters (tokens + messages) — durable when Postgres on. */
export let costMeter: CostMeter = new InMemoryCostMeter();

export let llm = createLlmGateway({
  costMeter,
  officeId: store.demo.officeId,
});

export let agent: GenericAgent = null as unknown as GenericAgent;

function buildAgent(): GenericAgent {
  const emptyRetrievePolicy = envEmptyRetrieveFallback();

  return new GenericAgent({
    retriever,
    llm,
    audit,
    activity,
    emptyRetrievePolicy,
    // Hire/office knob wins per turn; env is fallback only when unset.
    resolveEmptyRetrievePolicy: async () =>
      store.employee.emptyRetrievePolicy ?? envEmptyRetrieveFallback(),
    budgets: {
      maxToolCalls: Number(process.env.AGENT_MAX_TOOL_CALLS ?? 6),
      maxLlmCalls: Number(process.env.AGENT_MAX_LLM_CALLS ?? 3),
      maxTokens: Number(process.env.AGENT_MAX_TOKENS ?? 8000),
      wallClockMs: Number(process.env.AGENT_WALL_CLOCK_MS ?? 30_000),
    },
    loadCase: async (officeId, caseId) => store.loadCase(officeId, caseId),
    saveOutbound: async ({ officeId, caseId, body, actor }) => {
      const caseRow = await store.loadCase(officeId, caseId);
      const channel = (caseRow?.channel ?? "portal") as
        | "portal"
        | "sms"
        | "email"
        | "whatsapp";
      const msg = await store.addMessage({
        officeId,
        caseId,
        direction: "outbound",
        channel,
        body,
        actor,
      });
      costMeter.recordMessages(officeId, 1);
      if (channel === "sms") costMeter.recordSmsSegments(officeId, 1);
      // Enqueue durable outbound — worker (or memory inline flush) delivers via adapters.
      await enqueueChannelSend({
        officeId,
        channels,
        idempotencyKey: `channel.send:${msg.id}`,
        payload: {
          channel,
          to: caseRow?.customerRef ?? "portal-customer",
          message: { body },
          caseId,
          messageId: msg.id,
          actor,
        },
      });
    },
    markDisclosure: async (officeId, caseId) => {
      await store.markDisclosure(officeId, caseId);
    },
    createInternalTask: async ({ officeId, caseId, title }) => {
      return store.createInternalTask({
        id: randomUUID(),
        officeId,
        caseId,
        title,
      });
    },
    // AE-61 option A: soft escalate → HITL pause (Live lights up).
    softEscalateOpensHitl: true,
    openHitlPause: async ({ officeId, caseId, actor, reason }) => {
      await store.takeover(officeId, caseId, actor);
      await audit.append({
        officeId,
        caseId,
        actor,
        type: "hitl.takeover",
        payload: { reason },
      });
      const human = hitlHumanLabel(actor) ?? "Boss";
      await activity.emit({
        officeId,
        caseId,
        turnId: "00000000-0000-4000-8000-000000000000",
        type: "agent.paused",
        statusLine: `Paused — HITL · ${human} (escalated)`,
        payload: { actor, reason },
      });
    },
    resolveEmployeePackId: async () => store.employee.packId,
    resolveEmployeeName: async () => store.employee.name,
    listOfficeWorkflows: async (officeId) => store.listWorkflows(officeId),
    // Always inject Foundation HITL sinks + rely on GenericAgent foundationTools
    // (live send_channel) when a hired packId is bound — no optional stubs.
    loadPackToolHandlers: async (args) =>
      loadPackToolHandlers({
        ...args,
        hitlSinks: { store, audit, activity },
      }),
    routePackTool: routePackToolTurn,
  });
}

/**
 * Wire Case/Session + audit to Postgres when DATABASE_URL is set;
 * otherwise keep in-memory (CI / no Compose).
 */
export async function initAppContext(): Promise<void> {
  const runtime = createRuntimeStore();
  setStore(runtime);
  await runtime.ready();
  persistenceMode = runtime.mode;

  // Vertical packs register here via packs-boot (not direct vertical imports).
  registerEnabledPacks();

  const writers = createAuditWriters({ mode: runtime.mode });
  audit = writers.audit;
  activity = writers.activity;

  costMeter = await createCostMeter(runtime.mode);

  channels = createChannelRegistry({
    defaultOfficeId: store.demo.officeId,
  });
  portalChannel = channels.portal!;

  llm = createLlmGateway({
    costMeter,
    officeId: store.demo.officeId,
  });

  agent = buildAgent();
}
