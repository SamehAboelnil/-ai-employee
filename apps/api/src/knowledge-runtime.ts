import {
  createKnowledgeRegistry,
  FixtureRetriever,
  MergedRetriever,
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
 * - Default chat path: fixture handbook + ingested upload/vector chunks (AE-59 A).
 * - KB_MODE=vector → vector-only (ingest path).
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

/**
 * Chat/agent retriever.
 * Default (fixture): merge fixture + vector so Approve & sync policy uploads
 * are citeable on the local/demo path without flipping KB_MODE.
 */
export function createChatRetriever(): Retriever {
  const mode = process.env.KB_MODE ?? "fixture";
  if (mode === "vector" || mode === "pg" || mode === "memory") {
    return vectorRetriever;
  }
  return new MergedRetriever(fixtureRetriever, vectorRetriever);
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
