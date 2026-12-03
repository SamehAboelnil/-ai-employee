/**
 * Seed fixture office identity + print how to hit the chat slice.
 * Postgres migrate is separate (`make migrate`); this slice uses in-memory + fixture KB.
 */
import { store } from "./store.js";
import { FixtureRetriever } from "@ai-employee/foundation-knowledge";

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
