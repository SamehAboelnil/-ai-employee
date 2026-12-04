import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryRuntimeStore } from "./memory-store.js";

describe("MemoryRuntimeStore.offboardOffice", () => {
  it("clears one office without touching another", async () => {
    const store = new MemoryRuntimeStore();
    const officeA = store.demo.officeId;
    const officeB = "99999999-9999-4999-8999-999999999999";

    const caseA = await store.getOrCreateCase({
      officeId: officeA,
      customerRef: "a",
      channel: "portal",
    });
    const caseB = await store.getOrCreateCase({
      officeId: officeB,
      customerRef: "b",
      channel: "portal",
    });
    await store.addMessage({
      officeId: officeA,
      caseId: caseA.id,
      direction: "inbound",
      channel: "portal",
      body: "hi a",
      actor: "customer",
    });
    await store.addMessage({
      officeId: officeB,
      caseId: caseB.id,
      direction: "inbound",
      channel: "portal",
      body: "hi b",
      actor: "customer",
    });
    await store.createPolicyDraft({
      officeId: officeA,
      caseId: caseA.id,
      messageId: "00000000-0000-4000-8000-0000000000aa",
      kind: "kb_article",
      title: "A",
      body: "policy a",
      createdBy: "admin",
    });
    await store.createPolicyDraft({
      officeId: officeB,
      caseId: caseB.id,
      messageId: "00000000-0000-4000-8000-0000000000bb",
      kind: "kb_article",
      title: "B",
      body: "policy b",
      createdBy: "admin",
    });

    const result = await store.offboardOffice(officeA);
    assert.ok(result.cleared.cases >= 1);
    assert.ok(result.cleared.messages >= 1);
    assert.ok(result.cleared.policyDrafts >= 1);

    assert.equal(await store.loadCase(officeA, caseA.id), null);
    assert.ok(await store.loadCase(officeB, caseB.id));
    assert.equal((await store.listMessages(officeA, caseA.id)).length, 0);
    assert.equal((await store.listMessages(officeB, caseB.id)).length, 1);
    assert.equal((await store.listPolicyDrafts(officeA)).length, 0);
    assert.equal((await store.listPolicyDrafts(officeB)).length, 1);
  });
});
