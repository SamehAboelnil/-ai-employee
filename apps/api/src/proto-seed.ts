/**
 * Seed demo office + handbook KB sanity check.
 * Postgres migrate is separate (`make migrate`); default chat path uses fixture KB.
 * When DATABASE_URL is set, also upserts demo tenant/office/employee into Postgres.
 */
import "./load-env.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRuntimeStore, setStore, store } from "./store.js";
import {
  FixtureRetriever,
  KnowledgeSourceRegistry,
  MemoryKnowledgeStore,
  VectorRetriever,
} from "@ai-employee/foundation-knowledge";
import { ensureDemoOfficeInDb } from "./knowledge-runtime.js";

const here = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const runtime = createRuntimeStore();
  setStore(runtime);
  try {
    await runtime.ready();
  } catch (err) {
    console.warn(
      "Runtime store ready skipped:",
      err instanceof Error ? err.message : err,
    );
  }

  const retriever = new FixtureRetriever();
  const hits = await retriever.search(store.demo.officeId, "office hours", {
    k: 2,
  });

  console.log(
    `Demo office seeded (persistence=${store.mode} + fixture handbook KB)`,
  );
  console.log(JSON.stringify(store.demo, null, 2));
  console.log(`Fixture KB hits for "office hours": ${hits.length}`);
  if (hits.length < 1) {
    throw new Error("fixture handbook returned zero hits for office hours");
  }
  for (const h of hits) {
    console.log(`  - ${h.title}#${h.anchor ?? ""} score=${h.score.toFixed(2)}`);
  }

  // Also ensure seed via knowledge helper (no-op without DATABASE_URL).
  try {
    await ensureDemoOfficeInDb();
    if (process.env.DATABASE_URL?.trim()) {
      console.log("Demo office upserted into Postgres");
    }
  } catch (err) {
    console.warn(
      "Postgres demo office seed skipped:",
      err instanceof Error ? err.message : err,
    );
  }

  // Sanity-check upload ingest path without requiring Postgres.
  const handbookPath = path.resolve(
    here,
    "../../../packages/foundation-knowledge/src/fixtures/handbook.json",
  );
  const handbook = JSON.parse(readFileSync(handbookPath, "utf8")) as Array<{
    title: string;
    chunks: Array<{ anchor?: string; text: string }>;
  }>;
  const md = handbook
    .map((doc) => {
      const sections = doc.chunks
        .map((c) => `## ${c.anchor ?? "section"}\n${c.text}`)
        .join("\n\n");
      return `# ${doc.title}\n\n${sections}`;
    })
    .join("\n\n");

  const mem = new MemoryKnowledgeStore();
  const registry = new KnowledgeSourceRegistry({ store: mem });
  const source = await registry.registerSource({
    officeId: store.demo.officeId,
    type: "upload",
    config: {
      title: "Office Handbook",
      filename: "handbook.md",
      content: md,
    },
  });
  const report = await registry.sync(source.id);
  const vectorHits = await new VectorRetriever({ store: mem }).search(
    store.demo.officeId,
    "office hours",
    { k: 2 },
  );
  console.log(
    `Upload ingest sync: status=${report.status} chunks=${report.chunks}; vector hits=${vectorHits.length}`,
  );
  if (report.status !== "healthy" || vectorHits.length < 1) {
    throw new Error("handbook upload ingest failed");
  }

  console.log("\nNext:");
  console.log("  pnpm --filter @ai-employee/api dev");
  console.log("  pnpm --filter @ai-employee/portal dev");
  console.log("  pnpm --filter @ai-employee/worker dev   # optional stub");
  console.log("  make smoke                              # happy-path assertions");
  console.log("\nTry:");
  console.log(
    `  curl -s -X POST http://localhost:3001/v1/offices/${store.demo.officeId}/chat \\`,
  );
  console.log(`    -H 'content-type: application/json' \\`);
  console.log(
    `    -d '{"message":"What are your office hours?"}' | jq .`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
