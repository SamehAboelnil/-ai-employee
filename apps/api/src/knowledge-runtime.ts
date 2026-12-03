import {
  createKnowledgeRegistry,
  FixtureRetriever,
  VectorRetriever,
  type KnowledgeSourceRegistry,
  type Retriever,
} from "@ai-employee/foundation-knowledge";
import { createDb, offices, tenants } from "@ai-employee/foundation-db";
import { eq } from "drizzle-orm";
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

export async function ensureDemoOfficeInDb(): Promise<void> {
  if (kbStoreMode !== "postgres") return;
  const db = createDb();
  const officeId = store.demo.officeId;
  const tenantId = store.demo.tenantId;

  const existingOffice = await db
    .select()
    .from(offices)
    .where(eq(offices.id, officeId))
    .limit(1);
  if (existingOffice[0]) return;

  const existingTenant = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!existingTenant[0]) {
    await db.insert(tenants).values({ id: tenantId, name: "Demo Tenant" });
  }
  await db.insert(offices).values({
    id: officeId,
    tenantId,
    name: "Demo Office",
    status: "active",
    policyJson: {},
  });
}
