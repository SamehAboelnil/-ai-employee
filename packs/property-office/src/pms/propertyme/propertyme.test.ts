import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPmsConnector, resolvePmsMode } from "../resolve.js";
import {
  createFixturePropertyMeClient,
  createPropertyMePmsConnector,
} from "./index.js";
import { createLivePropertyMeClient } from "./live-client.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";

describe("resolvePmsMode", () => {
  it("defaults to mock", () => {
    assert.equal(resolvePmsMode({}), "mock");
    assert.equal(resolvePmsMode({ PMS_MODE: "MOCK" }), "mock");
    assert.equal(resolvePmsMode({ PMS_MODE: "nope" }), "mock");
  });

  it("accepts fixture and propertyme", () => {
    assert.equal(resolvePmsMode({ PMS_MODE: "fixture" }), "fixture");
    assert.equal(resolvePmsMode({ PMS_MODE: "propertyme" }), "propertyme");
  });
});

describe("PropertyMe fixture path (no network)", () => {
  it("createPmsConnector(fixture) never requires credentials", async () => {
    const pms = createPmsConnector({
      officeId: OFFICE,
      mode: "fixture",
      env: { PMS_MODE: "fixture" },
    });

    const created = await pms.createEnquiry({
      officeId: OFFICE,
      subject: "General hours question",
      body: "What time do you open?",
      intent: "general",
      dedupeKey: "fix-enq-1",
    });
    assert.ok(created.id);
    assert.equal(created.status, "open");
    assert.match(created.externalRef ?? "", /propertyme:task:/);

    const again = await pms.createEnquiry({
      officeId: OFFICE,
      subject: "General hours question",
      body: "What time do you open?",
      intent: "general",
      dedupeKey: "fix-enq-1",
    });
    assert.equal(again.id, created.id);

    const note = await pms.createNote({
      enquiryId: created.id,
      body: "Logged via PropertyMe fixture",
      kind: "general",
      dedupeKey: "fix-note-1",
    });
    assert.equal(note.enquiryId, created.id);
    assert.match(note.externalRef ?? "", /propertyme:comment:task:/);

    const balance = await pms.readBalance("tenancy:fixture-1");
    assert.ok(balance);
    assert.equal(balance.amountDueAud, 850);
    assert.equal(balance.daysOverdue, 14);
    assert.equal(balance.hardshipStop, false);
    assert.equal(balance.currency, "AUD");
  });

  it("maintenance enquiry creates a job-shaped record", async () => {
    const client = createFixturePropertyMeClient();
    const pms = createPropertyMePmsConnector(client, {
      officeId: OFFICE,
      defaultLotId: client.defaultLotId,
    });

    const created = await pms.createEnquiry({
      officeId: OFFICE,
      subject: "Kitchen leak",
      body: "Water under the sink",
      intent: "maintenance",
      customerRef: "lot:lot_fixture_1",
    });
    assert.match(created.externalRef ?? "", /propertyme:job:/);
    assert.equal(created.intent, "maintenance");

    const note = await pms.createNote({
      enquiryId: created.id,
      body: "Opened maintenance note",
      kind: "maintenance",
      estimatedSpendAud: 200,
    });
    assert.equal(note.kind, "maintenance");
    assert.match(note.body, /estimatedSpendAud:200/);
    assert.equal(client.listComments().length, 1);
    assert.equal(client.listComments()[0]?.ParentKind, "job");
  });

  it("setHardshipStop overlays balance and posts lot comment", async () => {
    const client = createFixturePropertyMeClient();
    const pms = createPropertyMePmsConnector(client, {
      officeId: OFFICE,
      defaultLotId: client.defaultLotId,
    });

    const stopped = await pms.setHardshipStop("tenancy:fixture-1", true);
    assert.equal(stopped.hardshipStop, true);
    const lotComments = client
      .listComments()
      .filter((c) => c.ParentKind === "lot");
    assert.equal(lotComments.length, 1);
    assert.match(lotComments[0]!.Comment, /hardship\/dispute stop ON/);

    const again = await pms.readBalance("tenancy:fixture-1");
    assert.equal(again?.hardshipStop, true);
  });

  it("reads seed enquiry from fixture client", async () => {
    const pms = createPmsConnector({ officeId: OFFICE, mode: "fixture" });
    const enquiry = await pms.readEnquiry("task_fixture_1");
    assert.ok(enquiry);
    assert.match(enquiry.subject, /after-hours leak/i);
  });
});

describe("PropertyMe live client (injected fetch, no real network)", () => {
  it("refresh_token grant then GET balance", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/connect/token")) {
        return new Response(
          JSON.stringify({ access_token: "tok_test", expires_in: 3600 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/tenancies/balances/")) {
        return new Response(
          JSON.stringify({
            Id: "tenancy:live-1",
            TotalArrears: 120,
            DaysInArrears: 3,
            LotId: "lot_live_1",
            ContactReference: "tenant:live-1",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unexpected", { status: 500 });
    };

    const client = createLivePropertyMeClient(
      {
        baseUrl: "https://app.propertyme.com/api",
        tokenUrl: "https://login.propertyme.com/connect/token",
        clientId: "cid",
        clientSecret: "csecret",
        refreshToken: "refresh",
        scope: "property:read",
      },
      fetchImpl,
    );

    const pms = createPropertyMePmsConnector(client, { officeId: OFFICE });
    const balance = await pms.readBalance("tenancy:live-1");
    assert.equal(balance?.amountDueAud, 120);
    assert.equal(balance?.daysOverdue, 3);
    assert.ok(calls.some((c) => c.includes("/connect/token")));
    assert.ok(calls.some((c) => c.includes("/tenancies/balances/")));
  });
});

describe("createPmsConnector live guard", () => {
  it("throws when propertyme mode lacks credentials", () => {
    assert.throws(
      () =>
        createPmsConnector({
          officeId: OFFICE,
          mode: "propertyme",
          env: { PMS_MODE: "propertyme" },
        }),
      /PROPERTYME_CLIENT_ID/,
    );
  });
});
