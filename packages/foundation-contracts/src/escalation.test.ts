import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HitlReleaseResolutionSchema,
  isCustomerEscalateRequest,
  normalizeEscalationReason,
} from "./escalation.js";

describe("normalizeEscalationReason", () => {
  it("maps known aliases onto the closed enum", () => {
    assert.equal(normalizeEscalationReason("empty_retrieve"), "empty_retrieve");
    assert.equal(
      normalizeEscalationReason("customer_requested"),
      "customer_requested",
    );
    assert.equal(normalizeEscalationReason("spend_cap"), "spend_cap");
    assert.equal(
      normalizeEscalationReason("arrears_hardship_stop"),
      "hardship_stop",
    );
    assert.equal(normalizeEscalationReason("manual"), "boss_manual");
    assert.equal(normalizeEscalationReason("weird_pack_reason"), "other");
  });
});

describe("isCustomerEscalateRequest", () => {
  it("accepts short escalate utterances", () => {
    assert.equal(
      isCustomerEscalateRequest("Please escalate to a human."),
      true,
    );
    assert.equal(isCustomerEscalateRequest("escalate"), true);
    assert.equal(isCustomerEscalateRequest("talk to a human"), true);
    assert.equal(isCustomerEscalateRequest("I want to escalate"), true);
  });

  it("rejects handbook FAQ questions about escalation", () => {
    assert.equal(
      isCustomerEscalateRequest(
        "Will the AI refuse or escalate to a human teammate?",
      ),
      false,
    );
    assert.equal(
      isCustomerEscalateRequest(
        "What happens if the AI employee cannot find an answer in the knowledge base?",
      ),
      false,
    );
  });
});

describe("HitlReleaseResolutionSchema", () => {
  it("accepts the closed release outcome enum", () => {
    assert.equal(
      HitlReleaseResolutionSchema.parse("approved_spend"),
      "approved_spend",
    );
    assert.equal(
      HitlReleaseResolutionSchema.parse("handed_back"),
      "handed_back",
    );
  });
});
