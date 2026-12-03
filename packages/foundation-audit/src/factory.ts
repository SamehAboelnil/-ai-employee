import type { ActivityWriter, AuditWriter } from "./writers.js";
import {
  MemoryActivityWriter,
  MemoryAuditWriter,
} from "./memory-store.js";
import {
  PostgresActivityWriter,
  PostgresAuditWriter,
} from "./pg-writers.js";

export type PersistenceMode = "memory" | "postgres";

/**
 * Resolve audit/activity backend.
 * Postgres when DATABASE_URL is set (unless AUDIT_STORE=memory override).
 */
export function resolveAuditStoreMode(
  env: NodeJS.ProcessEnv = process.env,
): PersistenceMode {
  const override = (env.AUDIT_STORE ?? env.RUNTIME_STORE)?.toLowerCase();
  if (override === "memory") return "memory";
  if (override === "postgres") return "postgres";
  return env.DATABASE_URL?.trim() ? "postgres" : "memory";
}

export function createAuditWriters(opts?: {
  mode?: PersistenceMode;
  databaseUrl?: string;
}): {
  mode: PersistenceMode;
  audit: AuditWriter;
  activity: ActivityWriter;
} {
  const mode = opts?.mode ?? resolveAuditStoreMode();
  if (mode === "postgres") {
    const url = opts?.databaseUrl ?? process.env.DATABASE_URL;
    return {
      mode,
      audit: PostgresAuditWriter.fromEnv(url),
      activity: PostgresActivityWriter.fromEnv(url),
    };
  }
  return {
    mode: "memory",
    audit: new MemoryAuditWriter(),
    activity: new MemoryActivityWriter(),
  };
}
