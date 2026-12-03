import { randomUUID } from "node:crypto";
import { MemoryRuntimeStore } from "./memory-store.js";
import { PostgresRuntimeStore } from "./pg-store.js";
import type { PersistenceMode, RuntimeStore } from "./store-types.js";
import { resolveRuntimeStoreMode } from "./store-types.js";

export type {
  CaseRow,
  DemoOffice,
  EmployeeConfig,
  InternalTaskRow,
  KbSourceState,
  MessageRow,
  PersistenceMode,
  RuntimeStore,
} from "./store-types.js";

export {
  defaultEmployee,
  defaultKb,
  demoIdsFromEnv,
  resolveRuntimeStoreMode,
} from "./store-types.js";

export function createRuntimeStore(opts?: {
  mode?: PersistenceMode;
  databaseUrl?: string;
}): RuntimeStore {
  const mode = opts?.mode ?? resolveRuntimeStoreMode();
  if (mode === "postgres") {
    return new PostgresRuntimeStore(opts?.databaseUrl);
  }
  return new MemoryRuntimeStore();
}

/** Mutable singleton — reassigned in `initAppContext`. */
export let store: RuntimeStore = new MemoryRuntimeStore();

export function setStore(next: RuntimeStore): void {
  store = next;
}

export { randomUUID };
