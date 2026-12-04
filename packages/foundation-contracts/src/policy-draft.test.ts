import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ApprovePolicyDraftSchema,
  CreatePolicyDraftSchema,
  PolicyDraftSchema,
  UpdatePolicyDraftSchema,
} from "./policy-draft.js";
import { AuditEventTypeSchema } from "./audit.js";

describe("policy draft contracts", () => {
  it("CreatePolicyDraftSchema requires case + message", () => {
    const ok = CreatePolicyDraftSchema.safeParse({
      caseId: "11111111-1111-4111-8111-111111111111",
      messageId: "msg-1",
      title: "After-hours reply",
    });
    assert.equal(ok.success, true);

    const missing = CreatePolicyDraftSchema.safeParse({
      caseId: "11111111-1111-4111-8111-111111111111",
    });
    assert.equal(missing.success, false);
  });

  it("PolicyDraftSchema allows draft → synced lifecycle", () => {
    const now = new Date().toISOString();
    const draft = PolicyDraftSchema.safeParse({
      id: "44444444-4444-4444-8444-444444444444",
      officeId: "11111111-1111-4111-8111-111111111111",
      caseId: "55555555-5555-4555-8555-555555555555",
      messageId: "msg-human-1",
      kind: "kb_article",
      title: "Policy from Live",
      body: "We refund deposits within 5 business days.",
      status: "draft",
      createdBy: "office-admin",
      createdAt: now,
    });
    assert.equal(draft.success, true);
  });

  it("PolicyDraftSchema allows rejected status", () => {
    const now = new Date().toISOString();
    const draft = PolicyDraftSchema.safeParse({
      id: "44444444-4444-4444-8444-444444444444",
      officeId: "11111111-1111-4111-8111-111111111111",
      caseId: "55555555-5555-4555-8555-555555555555",
      messageId: "msg-human-1",
      kind: "kb_article",
      title: "Bad promote",
      body: "oops",
      status: "rejected",
      createdBy: "office-admin",
      createdAt: now,
      rejectedBy: "office-admin",
      rejectedAt: now,
    });
    assert.equal(draft.success, true);
  });

  it("UpdatePolicyDraftSchema + ApprovePolicyDraftSchema accept edits", () => {
    assert.equal(
      UpdatePolicyDraftSchema.safeParse({
        title: "Handbook: deposits",
        body: "We refund deposits within 5 business days.",
      }).success,
      true,
    );
    assert.equal(
      ApprovePolicyDraftSchema.safeParse({
        actor: "office-admin",
        title: "Final title",
      }).success,
      true,
    );
  });

  it("audit enum includes kb.draft.* events", () => {
    for (const t of [
      "kb.draft.created",
      "kb.draft.approved",
      "kb.draft.synced",
      "kb.draft.rejected",
    ] as const) {
      assert.equal(AuditEventTypeSchema.safeParse(t).success, true);
    }
  });
});
