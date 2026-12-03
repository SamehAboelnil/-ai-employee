/**
 * Seed fixture office identity + print how to hit the chat slice.
 * Postgres migrate is separate (`make migrate`); default chat path uses fixture KB.
 * Knowledge lane registry (upload/url) is available via /v1/.../knowledge/* routes.
 */
import { store } from "./store.js";
import {
  FixtureRetriever,
  KnowledgeSourceRegistry,
  MemoryKnowledgeStore,
  VectorRetriever,
} from "@ai-employee/foundation-knowledge";

async function main() {
  const retriever = new FixtureRetriever();
  const hits = await retriever.search(store.demo.officeId, "office hours", {
    k: 2,
  });

  console.log("Demo office seeded (in-memory + fixture KB)");
  console.log(JSON.stringify(store.demo, null, 2));
  console.log(`Fixture KB hits for "office hours": ${hits.length}`);
  for (const h of hits) {
    console.log(`  - ${h.title}#${h.anchor ?? ""} score=${h.score.toFixed(2)}`);
  }

  // Sanity-check upload ingest path without requiring Postgres.
  const mem = new MemoryKnowledgeStore();
  const registry = new KnowledgeSourceRegistry({ store: mem });
  const source = await registry.registerSource({
    officeId: store.demo.officeId,
    type: "upload",
    config: {
      title: "Proto Handbook",
      filename: "proto.md",
      content: "# Hours\nOffice hours are Monday–Friday 9–5 Australia/Sydney.",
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

  console.log("\nTry:");
  console.log(
    `  curl -s -X POST http://localhost:3001/v1/offices/${store.demo.officeId}/chat \\`,
  );
  console.log(
    `    -H 'content-type: application/json' \\`,
  );
  console.log(
    `    -d '{"message":"What are your office hours?"}' | jq .`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
