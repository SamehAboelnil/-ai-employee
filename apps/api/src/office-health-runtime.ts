import {
  aggregateOfficeHealth,
  auditHasTraffic,
  findLastGoodTurn,
  type OfficeHealthSnapshot,
} from "@ai-employee/foundation-trust";
import { audit, persistenceMode } from "./app-context.js";
import { knowledgeRegistry } from "./knowledge-runtime.js";
import { store } from "./store.js";

function resolveOutboxMode(): "memory" | "postgres" {
  const raw = process.env.OUTBOX_MODE?.trim().toLowerCase();
  if (raw === "postgres") return "postgres";
  if (raw === "memory") return "memory";
  return process.env.DATABASE_URL?.trim() ? "postgres" : "memory";
}

async function probeWorker(): Promise<{
  ok: boolean | null;
  lastStatus: string | null;
}> {
  const base =
    process.env.WORKER_HEALTH_URL?.trim() ||
    `http://127.0.0.1:${process.env.WORKER_PORT ?? "3002"}`;
  const url = `${base.replace(/\/$/, "")}/healthz`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 800);
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) return { ok: false, lastStatus: null };
    const body = (await res.json()) as {
      ok?: boolean;
      lastStatus?: string;
    };
    return {
      ok: body.ok === true,
      lastStatus: body.lastStatus ?? null,
    };
  } catch {
    return { ok: null, lastStatus: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gather store/audit/KB/worker snapshots and aggregate Office health.
 * Keeps process `/healthz` dumb for ALB.
 */
export async function buildOfficeHealth(
  officeId: string,
): Promise<OfficeHealthSnapshot> {
  const outboxMode = resolveOutboxMode();
  let workerOk: boolean | null = null;
  let workerLastStatus: string | null = null;
  if (outboxMode === "postgres") {
    const probe = await probeWorker();
    workerOk = probe.ok;
    workerLastStatus = probe.lastStatus;
  }

  const registered = await knowledgeRegistry.store.listSources(officeId);
  const mapped = await Promise.all(
    registered.map(async (s: { id: string; status: string; lastSyncAt: string | null }) => {
      const health = await knowledgeRegistry.getHealth(officeId, s.id);
      return {
        id: s.id,
        status: health?.status ?? s.status,
        syncedAt: s.lastSyncAt,
      };
    }),
  );

  // Demo handbook always surfaces in portal KB Sync — include it in aggregate.
  const sources = [
    {
      id: store.kb.id,
      status: store.kb.status,
      syncedAt: store.kb.syncedAt,
    },
    ...mapped,
  ];

  const events = await audit.list(officeId);
  const lastGood = findLastGoodTurn(events);

  return aggregateOfficeHealth({
    officeId,
    runtime: {
      apiOk: true,
      persistence: persistenceMode,
      outboxMode,
      workerOk,
      workerLastStatus,
    },
    channels: store.employee.channels,
    employeeStatus: store.employee.status,
    knowledge: { sources },
    agent: {
      lastGoodTurnAt: lastGood?.at ?? null,
      lastGoodTurnType: lastGood?.type ?? null,
      hasTraffic: auditHasTraffic(events),
    },
  });
}
