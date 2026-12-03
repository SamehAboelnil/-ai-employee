import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FixtureRetriever } from "./fixture-retriever.js";
import { chunkText } from "./chunking.js";
import { cosineSimilarity, LocalStubEmbedder } from "./embedder.js";
import { KnowledgeSourceRegistry } from "./registry.js";
import { MemoryKnowledgeStore } from "./store.js";
import { VectorRetriever } from "./vector-retriever.js";

describe("chunkText", () => {
  it("splits on markdown headings and keeps anchors", () => {
    const chunks = chunkText(
      `# Hours\nWe are open 9-5.\n\n# Support\nEmail support@example.com for help.`,
    );
    assert.ok(chunks.length >= 2);
    assert.equal(chunks[0]?.anchor, "hours");
    assert.match(chunks[0]?.text ?? "", /open 9-5/i);
  });

  it("applies overlap on long sections", () => {
    const long = "word ".repeat(400);
    const chunks = chunkText(long, { maxChars: 200, overlap: 40 });
    assert.ok(chunks.length > 1);
  });
});

describe("FixtureRetriever", () => {
  it("still returns handbook citations for office-hours query", async () => {
    const retriever = new FixtureRetriever();
    const hits = await retriever.search("office-1", "What are the office hours?");
    assert.ok(hits.length > 0);
    assert.ok(hits[0]?.syncedAt);
    assert.match(hits[0]?.title ?? "", /handbook/i);
  });

  it("refuses ungrounded queries with empty hits", async () => {
    const retriever = new FixtureRetriever();
    const hits = await retriever.search(
      "office-1",
      "quantum zucchini tariff schedule",
    );
    assert.equal(hits.length, 0);
  });
});

describe("KnowledgeSourceRegistry upload ingest", () => {
  it("registers upload source, syncs, and retrieves with syncedAt", async () => {
    const store = new MemoryKnowledgeStore();
    const embedder = new LocalStubEmbedder();
    const registry = new KnowledgeSourceRegistry({ store, embedder });
    const officeId = "11111111-1111-4111-8111-111111111111";

    const source = await registry.registerSource({
      officeId,
      type: "upload",
      config: {
        title: "Office Handbook",
        filename: "handbook.md",
        content: `# Hours
Our office hours are Monday to Friday, 9:00 AM to 5:00 PM Australia/Sydney.

# Support
For support, email support@example.com or use the portal chat.`,
      },
    });

    const report = await registry.sync(source.id);
    assert.equal(report.status, "healthy");
    assert.ok(report.chunks >= 1);
    assert.ok(report.syncedAt);

    const health = await registry.getHealth(officeId, source.id);
    assert.ok(health);
    assert.equal(health?.status, "healthy");
    assert.ok((health?.chunks ?? 0) >= 1);

    const retriever = new VectorRetriever({ store, embedder, minScore: 0.1 });
    const hits = await retriever.search(officeId, "What are office hours in Sydney?", {
      k: 3,
    });
    assert.ok(hits.length > 0, "expected vector hits after upload sync");
    assert.ok(hits[0]?.syncedAt, "citations must include syncedAt");
    assert.ok(hits[0]?.documentId);
    assert.match(hits[0]?.excerpt ?? "", /hours|Sydney|Monday/i);
  });

  it("syncs URL sources via injected fetcher", async () => {
    const store = new MemoryKnowledgeStore();
    const embedder = new LocalStubEmbedder();
    const registry = new KnowledgeSourceRegistry({
      store,
      embedder,
      urlFetcher: async () => ({
        body: "# Escalation\nIf the AI cannot find an answer it will escalate to a human.",
        contentType: "text/markdown",
      }),
    });
    const officeId = "11111111-1111-4111-8111-111111111111";
    const source = await registry.registerSource({
      officeId,
      type: "url",
      config: { url: "https://example.com/handbook.md", title: "Escalation Policy" },
    });
    const report = await registry.sync(source.id);
    assert.equal(report.status, "healthy");
    assert.ok(report.chunks >= 1);

    const retriever = new VectorRetriever({ store, embedder, minScore: 0.05 });
    const hits = await retriever.search(officeId, "escalate to a human", { k: 2 });
    assert.ok(hits.length > 0);
    assert.ok(hits[0]?.syncedAt);
  });
});

describe("LocalStubEmbedder", () => {
  it("is deterministic and cosine-self is ~1", async () => {
    const e = new LocalStubEmbedder();
    const [a, b] = await e.embed(["office hours sydney", "office hours sydney"]);
    assert.ok(a && b);
    assert.ok(cosineSimilarity(a, b) > 0.99);
  });
});
