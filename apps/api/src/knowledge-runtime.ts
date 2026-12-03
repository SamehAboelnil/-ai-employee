import {
  createKnowledgeRegistry,
  FixtureRetriever,
  VectorRetriever,
  type KnowledgeSourceRegistry,
  type Retriever,
} from "@ai-employee/foundation-knowledge";
import {
  createDb,
  ensureDemoOfficeSeed,
} from "@ai-employee/foundation-db";
import { store } from "./store.js";

/**
 * Knowledge runtime for API.
 * - Default chat path stays on FixtureRetriever (prototype cite-or-refuse).
 * - Registry + VectorRetriever power upload/URL/Confluence/Google Drive ingest
 *   (+ pgvector when KB_STORE=postgres). Connectors default to *_MODE=mock.
 */
const kbStoreMode =
  (process.env.KB_STORE as "memory" | "postgres" | undefined) ?? "memory";

export const knowledgeRegistry: KnowledgeSourceRegistry = createKnowledgeRegistry({
  mode: kbStoreMode,
});

export const vectorRetriever = new VectorRetriever({
  store: knowledgeRegistry.store,
  embedder: knowledgeRegistry.embedder,
});

export const fixtureRetriever = new FixtureRetriever();

/** Chat/agent retriever — fixture unless KB_MODE=vector. */
export function createChatRetriever(): Retriever {
  const mode = process.env.KB_MODE ?? "fixture";
  if (mode === "vector" || mode === "pg" || mode === "memory") {
    return vectorRetriever;
  }
  return fixtureRetriever;
}

/** Seed demo tenant/office/employee when Postgres is available. */
export async function ensureDemoOfficeInDb(): Promise<void> {
  if (!process.env.DATABASE_URL?.trim()) return;
  const db = createDb();
  await ensureDemoOfficeSeed(db, {
    tenantId: store.demo.tenantId,
    officeId: store.demo.officeId,
    employeeId: store.demo.employeeId,
    employeeName: store.demo.employeeName,
    jobScopeText: store.employee.jobScope,
  });
}
