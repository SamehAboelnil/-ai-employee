#!/usr/bin/env node
/**
 * M0 local smoke — grounded FAQ, refuse, HITL takeover in audit.
 * Uses mock LLM + fixture KB; no real AWS.
 *
 * Persistence:
 *   - DATABASE_URL set (local `.env` after `make up` + `make migrate`) → Postgres Case/audit
 *   - DATABASE_URL unset (CI) → in-memory fallback still passes
 *
 * Usage:
 *   make up && make migrate && pnpm smoke
 *   pnpm smoke                 # starts API child process
 *   SMOKE_EXTERNAL_API=1 pnpm smoke   # hit already-running API
 */
import { spawn } from "node:child_process";
import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
config({ path: path.join(root, ".env") });

const OFFICE =
  process.env.DEMO_OFFICE_ID ?? "11111111-1111-4111-8111-111111111111";
const PORT = Number(process.env.API_PORT ?? 3001);
const BASE = process.env.SMOKE_API_BASE ?? `http://127.0.0.1:${PORT}`;
const external = process.env.SMOKE_EXTERNAL_API === "1";

/** Local DEV_AUTH role header (Compose default). */
function roleHeaders(role) {
  return { "x-ai-employee-role": role };
}

function fail(msg, detail) {
  console.error(`FAIL: ${msg}`);
  if (detail !== undefined) console.error(detail);
  process.exitCode = 1;
}

async function waitForHealth(ms = 30_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`API not healthy at ${BASE}/healthz within ${ms}ms`);
}

async function json(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`non-json (${res.status}): ${text.slice(0, 200)}`);
  }
}

async function runChecks() {
  console.log(`Smoke against ${BASE} (office=${OFFICE})`);

  const health = await json(await fetch(`${BASE}/healthz`));
  if (!health.ok) {
    fail("healthz not ok", health);
  } else {
    // Child smoke process forces memory; only assert postgres when hitting an
    // already-running API that opted into Postgres (SMOKE_EXTERNAL_API=1).
    const expectPg =
      external &&
      Boolean(process.env.DATABASE_URL?.trim()) &&
      process.env.RUNTIME_STORE !== "memory" &&
      process.env.AUDIT_STORE !== "memory";
    if (expectPg && health.persistence !== "postgres") {
      fail("expected postgres persistence when DATABASE_URL set", health);
    } else {
      console.log(`OK healthz persistence=${health.persistence ?? "unknown"}`);
    }
  }

  // 0) RBAC — customer cannot takeover / hire; missing auth → 401
  const unauth = await fetch(`${BASE}/v1/offices/${OFFICE}/employee`);
  if (unauth.status !== 401) {
    fail("expected 401 without auth header", await unauth.text());
  } else {
    console.log("OK unauthenticated → 401");
  }

  const customerTakeoverProbe = await fetch(
    `${BASE}/v1/offices/${OFFICE}/cases/00000000-0000-4000-8000-000000000099/takeover`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("customer"),
      },
      body: JSON.stringify({ actor: "maya" }),
    },
  );
  if (customerTakeoverProbe.status !== 403) {
    fail(
      "customer takeover should be 403",
      await customerTakeoverProbe.text(),
    );
  } else {
    console.log("OK customer takeover forbidden");
  }

  const customerHire = await fetch(`${BASE}/v1/offices/${OFFICE}/employee`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      ...roleHeaders("customer"),
    },
    body: JSON.stringify({ name: "Hacker" }),
  });
  if (customerHire.status !== 403) {
    fail("customer hire/PUT should be 403", await customerHire.text());
  } else {
    console.log("OK customer hire forbidden");
  }

  // 0b) Pack registry — hire-safe list + select (no systemClients / secrets)
  const packsRes = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/packs`, {
      headers: roleHeaders("office_admin"),
    }),
  );
  const packs = Array.isArray(packsRes.packs) ? packsRes.packs : [];
  if (packs.length < 1) {
    fail("expected at least one registered pack", packsRes);
  } else if (!packs[0]?.id || !packs[0]?.name || !packs[0]?.defaultJobScope) {
    fail("pack hire view missing id/name/defaultJobScope", packs[0]);
  } else if (
    packs.some(
      (p) =>
        p &&
        typeof p === "object" &&
        Object.prototype.hasOwnProperty.call(p, "systemClients"),
    )
  ) {
    fail("pack hire view must omit systemClients", packs);
  } else {
    console.log(`OK packs list — n=${packs.length} id=${packs[0].id}`);
  }

  const hirePackId = packs[0]?.id;
  if (hirePackId) {
    const hired = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/employee`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("office_admin"),
        },
        body: JSON.stringify({
          packId: hirePackId,
          jobScope: packs[0].defaultJobScope,
        }),
      }),
    );
    if (hired.employee?.packId !== hirePackId) {
      fail("employee packId not persisted", hired);
    } else {
      console.log(`OK hire selected pack=${hirePackId}`);
    }

    // Pack tools must bind onto ToolBus when packId is set
    const tools = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/agent/tools`, {
        headers: roleHeaders("office_admin"),
      }),
    );
    const requiredPackTools = [
      "enquiry_intake",
      "maintenance_note_create",
      "arrears_soft_collect",
    ];
    const missing = requiredPackTools.filter(
      (name) => !Array.isArray(tools.pack) || !tools.pack.includes(name),
    );
    if (tools.packId !== hirePackId) {
      fail("agent tools packId mismatch", tools);
    } else if (missing.length) {
      fail(`pack tools missing: ${missing.join(",")}`, tools);
    } else {
      console.log(
        `OK pack tools bound — n=${tools.pack.length} foundation=${tools.foundation?.length ?? 0}`,
      );
    }

    const intake = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/agent/tools/invoke`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("office_admin"),
        },
        body: JSON.stringify({
          tool: "enquiry_intake",
          input: {
            officeId: OFFICE,
            subject: "Smoke enquiry",
            body: "Please log this general office enquiry from smoke.",
            channel: "portal",
            customerRef: "smoke-customer",
          },
        }),
      }),
    );
    if (!intake.ok || intake.result?.workflow !== "enquiry_intake") {
      fail("enquiry_intake pack tool invoke failed", intake);
    } else {
      console.log(`OK pack tool invoke enquiry_intake — id=${intake.result?.enquiry?.id}`);
    }

    // Mid-turn pack tool routing via GenericAgent (mock LLM path) — not only POST /agent/tools
    const routedChat = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/chat`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("customer"),
        },
        body: JSON.stringify({
          message: "Please log this: leaking hot water system in unit 9 bathroom",
          customerRef: "smoke-pack-route",
        }),
      }),
    );
    if (routedChat.outcome !== "grounded" && routedChat.outcome !== "refused") {
      fail("expected pack-routed chat outcome", routedChat);
    } else if (!routedChat.caseId) {
      fail("missing caseId from pack-routed chat", routedChat);
    } else {
      const routedAudit = await json(
        await fetch(
          `${BASE}/v1/offices/${OFFICE}/cases/${routedChat.caseId}/audit`,
          { headers: roleHeaders("office_admin") },
        ),
      );
      const routedTypes = (routedAudit.events ?? []).map((e) => e.type);
      const routedPackTool = (routedAudit.events ?? []).some(
        (e) =>
          e.type === "pack.tool.routed" &&
          e.payload?.tool === "enquiry_intake",
      );
      const routedInvoke = (routedAudit.events ?? []).some(
        (e) =>
          e.type === "tool.requested" &&
          e.payload?.tool === "enquiry_intake" &&
          e.payload?.pack === true,
      );
      if (!routedPackTool || !routedInvoke) {
        fail("expected mid-turn pack.tool.routed + enquiry_intake invoke", {
          types: routedTypes,
          events: routedAudit.events,
        });
      } else {
        console.log(
          `OK pack tool mid-turn route enquiry_intake — case=${routedChat.caseId} outcome=${routedChat.outcome}`,
        );
      }
    }
    // Keep pack hired through chat so HITL/channel inject can be verified with a caseId.
  }

  // 1) Grounded FAQ with citations
  const grounded = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("customer"),
      },
      body: JSON.stringify({
        message: "What are your office hours?",
        customerRef: "smoke-customer",
      }),
    }),
  );
  if (grounded.outcome !== "grounded") {
    fail("expected grounded outcome", grounded);
  } else if (!Array.isArray(grounded.citations) || grounded.citations.length < 1) {
    fail("expected citations on grounded answer", grounded);
  } else if (!String(grounded.reply ?? "").toLowerCase().includes("hour")) {
    fail("grounded reply missing hours content", grounded.reply);
  } else if (!grounded.citations.some((c) => typeof c.syncedAt === "string")) {
    fail("expected citation syncedAt on grounded answer (SA G6)", grounded.citations);
  } else {
    console.log(
      `OK grounded — case=${grounded.caseId} citations=${grounded.citations.length} syncedAt`,
    );
  }

  const caseId = grounded.caseId;
  if (!caseId) {
    fail("missing caseId from grounded chat");
    return;
  }

  // 1b) Hired pack host inject: spend HITL → Foundation takeover; arrears → send_channel
  if (hirePackId) {
    const spendPending = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/agent/tools/invoke`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("office_admin"),
        },
        body: JSON.stringify({
          tool: "maintenance_note_create",
          caseId,
          input: {
            enquiryId: "enq_mock_1",
            body: "Smoke over-cap maintenance — needs human spend approval",
            estimatedSpendAud: 900,
            spendCapAud: 500,
            autoApprove: false,
            officeId: OFFICE,
            caseId,
            dedupeKey: "smoke-spend-hitl",
          },
        }),
      }),
    );
    if (
      !spendPending.ok ||
      spendPending.result?.status !== "pending_approval" ||
      spendPending.result?.approval?.mode !== "foundation" ||
      spendPending.result?.approval?.foundationHitl !== true
    ) {
      fail("expected foundation spend HITL pending", spendPending);
    } else {
      console.log("OK pack spend HITL → foundation takeover");
    }

    const spendAudit = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/cases/${caseId}/audit`, {
        headers: roleHeaders("office_admin"),
      }),
    );
    const spendTypes = (spendAudit.events ?? []).map((e) => e.type);
    if (!spendTypes.includes("hitl.takeover")) {
      fail("pack spend missing hitl.takeover in audit", spendTypes);
    } else {
      console.log("OK pack spend hitl.takeover in audit");
    }

    const spendRelease = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/cases/${caseId}/release`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("office_admin"),
        },
        body: JSON.stringify({
          actor: "office-admin",
          resolution: "approved_spend",
        }),
      }),
    );
    if (!spendRelease.ok || spendRelease.resolution !== "approved_spend") {
      fail("release after pack spend HITL failed", spendRelease);
    } else {
      console.log("OK release after pack spend HITL (resolution=approved_spend)");
    }

    const spendAuditAfter = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/cases/${caseId}/audit`, {
        headers: roleHeaders("office_admin"),
      }),
    );
    const releaseEvt = (spendAuditAfter.events ?? []).find(
      (e) => e.type === "hitl.release" && e.payload?.resolution === "approved_spend",
    );
    if (!releaseEvt) {
      fail("expected hitl.release with resolution approved_spend", spendAuditAfter.events);
    } else {
      console.log("OK hitl.release audit carries resolution");
    }

    const arrears = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/agent/tools/invoke`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("office_admin"),
        },
        body: JSON.stringify({
          tool: "arrears_soft_collect",
          caseId,
          input: {
            tenancyRef: "tenancy:mock-1",
            officeId: OFFICE,
            caseId,
            reminderBody: "Smoke soft reminder via injected send_channel",
            estimatedSpendAud: 1,
            channel: "portal",
            dedupeKey: "smoke-arrears-channel",
          },
        }),
      }),
    );
    if (
      !arrears.ok ||
      arrears.result?.status !== "reminder_enqueued" ||
      arrears.result?.outbound?.via !== "send_channel"
    ) {
      fail("expected arrears reminder via send_channel", arrears);
    } else {
      console.log("OK pack arrears → send_channel");
    }

    // Clear pack selection (Foundation handbook-only)
    const cleared = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/employee`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("office_admin"),
        },
        body: JSON.stringify({ packId: null }),
      }),
    );
    if (cleared.employee?.packId != null) {
      fail("expected packId null after clear", cleared);
    } else {
      console.log("OK hire cleared pack (foundation)");
    }

    const toolsCleared = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/agent/tools`, {
        headers: roleHeaders("office_admin"),
      }),
    );
    if (toolsCleared.packId != null || (toolsCleared.pack?.length ?? 0) !== 0) {
      fail("expected no pack tools after clear", toolsCleared);
    } else {
      console.log("OK pack tools unbound after clear");
    }
  }

  // 2) Refuse path
  const refused = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("customer"),
      },
      body: JSON.stringify({
        message: "What is the CEO sandwich preference xyzzy-unknown-42?",
        caseId,
        customerRef: "smoke-customer",
      }),
    }),
  );
  if (refused.outcome !== "refused" && refused.outcome !== "escalated") {
    fail("expected refused or escalated outcome", refused);
  } else {
    console.log(`OK refuse/escalate — outcome=${refused.outcome}`);
  }

  // 2a) Hire empty-retrieve knob → escalate without API restart / .env
  const hireEscalate = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/employee`, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("office_admin"),
      },
      body: JSON.stringify({ emptyRetrievePolicy: "escalate" }),
    }),
  );
  if (hireEscalate.employee?.emptyRetrievePolicy !== "escalate") {
    fail("expected emptyRetrievePolicy=escalate after hire PUT", hireEscalate);
  }
  const emptyEscalate = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("customer"),
      },
      body: JSON.stringify({
        message: "What is the unicorn pastry inventory xyzzy-empty-esc?",
        customerRef: "smoke-empty-esc",
      }),
    }),
  );
  if (emptyEscalate.outcome !== "escalated") {
    fail(
      "hire emptyRetrievePolicy=escalate should escalate empty KB",
      emptyEscalate,
    );
  } else {
    console.log("OK hire emptyRetrievePolicy escalate without restart");
  }
  // Restore refuse for remainder of smoke
  await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/employee`, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("office_admin"),
      },
      body: JSON.stringify({ emptyRetrievePolicy: "refuse" }),
    }),
  );

  // 2b) Customer request-escalate CTA (after refuse on a fresh case)
  const escalateCase = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("customer"),
      },
      body: JSON.stringify({
        message: "What is the quantum zucchini tariff schedule xyzzy-esc-1?",
        customerRef: "smoke-escalate-customer",
      }),
    }),
  );
  if (escalateCase.outcome !== "refused" && escalateCase.outcome !== "escalated") {
    fail("expected refuse before request-escalate", escalateCase);
  }
  const escalated = await json(
    await fetch(
      `${BASE}/v1/offices/${OFFICE}/cases/${escalateCase.caseId}/request-escalate`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("customer"),
        },
        body: JSON.stringify({ message: "Please escalate to a human." }),
      },
    ),
  );
  if (escalated.outcome !== "escalated") {
    fail("request-escalate expected outcome=escalated", escalated);
  }
  const escAudit = await json(
    await fetch(
      `${BASE}/v1/offices/${OFFICE}/cases/${escalateCase.caseId}/audit`,
      { headers: roleHeaders("office_admin") },
    ),
  );
  const escTypes = (escAudit.events ?? []).map((e) => e.type);
  if (!escTypes.includes("answer.escalated")) {
    fail("request-escalate missing answer.escalated", escTypes);
  }
  if (!escTypes.includes("hitl.takeover")) {
    fail("request-escalate missing hitl.takeover (option A)", escTypes);
  }
  const escTakeover = (escAudit.events ?? []).find(
    (e) => e.type === "hitl.takeover",
  );
  if (escTakeover?.payload?.reason !== "customer_requested") {
    fail("takeover reason expected customer_requested", escTakeover);
  }
  if (
    escAudit.hitlTiming?.timeToHitlMs == null &&
    escAudit.hitlTiming?.takeoverAt == null
  ) {
    fail("audit missing hitlTiming", escAudit.hitlTiming);
  } else {
    console.log(
      `OK customer request-escalate → answer.escalated + HITL (t→HITL=${escAudit.hitlTiming?.timeToHitlMs ?? "n/a"}ms)`,
    );
  }

  // 3) One-click takeover visible in audit (office_admin)
  const takeover = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/cases/${caseId}/takeover`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("office_admin"),
      },
      body: JSON.stringify({ actor: "office-admin" }),
    }),
  );
  if (!takeover.ok) {
    fail("takeover failed", takeover);
  }

  const customerAudit = await fetch(
    `${BASE}/v1/offices/${OFFICE}/cases/${caseId}/audit`,
    { headers: roleHeaders("customer") },
  );
  if (customerAudit.status !== 403) {
    fail("customer audit should be 403", await customerAudit.text());
  } else {
    console.log("OK customer audit forbidden");
  }

  const audit = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/cases/${caseId}/audit`, {
      headers: roleHeaders("office_admin"),
    }),
  );
  const types = (audit.events ?? []).map((e) => e.type);
  if (!types.includes("hitl.takeover")) {
    fail("audit missing hitl.takeover", types);
  } else if (!types.includes("answer.grounded") && !types.includes("retrieve.executed")) {
    // grounded path should have left audit crumbs; tolerate retrieve-only if naming differs
    const hasGroundingSignal = types.some(
      (t) =>
        t === "answer.grounded" ||
        t === "answer.refused" ||
        t === "message.outbound" ||
        t === "tool.completed",
    );
    if (!hasGroundingSignal) {
      fail("audit missing grounding/outbound signals", types);
    } else {
      console.log(`OK takeover in audit — events=${types.join(",")}`);
    }
  } else {
    console.log(`OK takeover in audit — events=${types.join(",")}`);
  }

  // 4) SMS stub webhook (no secrets) — second channel path
  const sms = await json(
    await fetch(`${BASE}/v1/webhooks/twilio`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        MessageSid: `SM-smoke-${Date.now()}`,
        From: "+61400000999",
        Body: "What are your office hours?",
        OfficeId: OFFICE,
      }),
    }),
  );
  if (sms.deduped === true) {
    fail("unexpected dedupe on unique MessageSid", sms);
  } else if (!sms.ok) {
    fail("sms webhook failed", sms);
  } else if (sms.outcome && sms.outcome !== "grounded") {
    fail("sms webhook expected grounded FAQ", sms);
  } else {
    console.log(
      `OK sms webhook stub — outcome=${sms.outcome ?? "accepted"} case=${sms.caseId}`,
    );
  }

  // 4b) Email stub webhook — third channel path (multi-channel smoke)
  const email = await json(
    await fetch(`${BASE}/v1/webhooks/postmark`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        MessageID: `pm-smoke-${Date.now()}`,
        From: "smoke@example.com",
        Subject: "Hours",
        TextBody: "What are your office hours?",
        OfficeId: OFFICE,
      }),
    }),
  );
  if (email.deduped === true) {
    fail("unexpected dedupe on unique email MessageID", email);
  } else if (!email.ok) {
    fail("email webhook failed", email);
  } else if (email.outcome && email.outcome !== "grounded") {
    fail("email webhook expected grounded FAQ", email);
  } else {
    console.log(
      `OK email webhook stub — outcome=${email.outcome ?? "accepted"} case=${email.caseId}`,
    );
  }

  // 5) KB sources list (portal-compatible) + upload ingest register/sync
  const kb = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/knowledge/sources`, {
      headers: roleHeaders("office_admin"),
    }),
  );
  if (!Array.isArray(kb.sources) || kb.sources.length < 1) {
    fail("knowledge sources empty", kb);
  } else if (!kb.sources[0]?.filename) {
    fail("knowledge source missing portal fields", kb.sources[0]);
  } else {
    console.log(`OK kb sources — ${kb.sources[0].filename}`);
  }

  const uploadReg = await fetch(`${BASE}/v1/offices/${OFFICE}/knowledge/sources`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...roleHeaders("office_admin"),
    },
    body: JSON.stringify({
      type: "upload",
      config: {
        title: "Smoke upload",
        filename: "smoke-upload.md",
        content:
          "# Smoke FAQ\n\nOffice hours for smoke ingest are Monday–Friday 9–17.",
      },
    }),
  });
  const uploadBody = await json(uploadReg);
  if (uploadReg.status !== 201 || !uploadBody.id) {
    fail("upload register failed", uploadBody);
  } else {
    const synced = await json(
      await fetch(
        `${BASE}/v1/offices/${OFFICE}/knowledge/sources/${uploadBody.id}/sync`,
        {
          method: "POST",
          headers: roleHeaders("office_admin"),
        },
      ),
    );
    if (!synced.ok || synced.source?.status !== "healthy") {
      fail("upload sync not healthy", synced);
    } else {
      console.log(
        `OK upload ingest — source=${uploadBody.id} chunks=${synced.source?.chunkCount ?? synced.report?.chunks}`,
      );
    }
  }

  // 6) Activity SSE stream (snapshot event)
  const sse = await fetch(
    `${BASE}/v1/offices/${OFFICE}/cases/${caseId}/activity/stream`,
    {
      headers: {
        Accept: "text/event-stream",
        ...roleHeaders("office_admin"),
      },
    },
  );
  if (!sse.ok || !sse.body) {
    fail("activity SSE failed to open", await sse.text());
  } else {
    const reader = sse.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let sawSnapshot = false;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !sawSnapshot) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      if (buf.includes("event: snapshot")) {
        sawSnapshot = true;
        break;
      }
    }
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    if (!sawSnapshot) {
      fail("activity SSE missing snapshot event", buf.slice(0, 400));
    } else {
      console.log("OK activity SSE snapshot");
    }
  }

  // 7) Boss HITL reply → KB policy draft → approve → sync (no silent learning)
  const humanMsg = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/cases/${caseId}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("office_admin"),
      },
      body: JSON.stringify({
        body: "Refunds for bond interest are issued within five business days.",
        actor: "office-admin",
      }),
    }),
  );
  if (!humanMsg.ok || !humanMsg.message?.id) {
    fail("human message during takeover failed", humanMsg);
  } else {
    const drafted = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/policy-drafts`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...roleHeaders("office_admin"),
        },
        body: JSON.stringify({
          caseId,
          messageId: humanMsg.message.id,
          title: "Bond interest refunds",
        }),
      }),
    );
    if (!drafted.ok || !drafted.draft?.id) {
      fail("policy draft create failed", drafted);
    } else {
      const listed = await json(
        await fetch(`${BASE}/v1/offices/${OFFICE}/policy-drafts?status=draft`, {
          headers: roleHeaders("office_admin"),
        }),
      );
      const found = (listed.drafts ?? []).some(
        (d) => d.id === drafted.draft.id,
      );
      if (!found) {
        fail("policy draft missing from list", listed);
      } else {
        const approved = await json(
          await fetch(
            `${BASE}/v1/offices/${OFFICE}/policy-drafts/${drafted.draft.id}/approve`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                ...roleHeaders("office_admin"),
              },
              body: JSON.stringify({ actor: "office-admin" }),
            },
          ),
        );
        if (
          !approved.ok ||
          approved.draft?.status !== "synced" ||
          !approved.source?.id
        ) {
          fail("policy draft approve/sync failed", approved);
        } else {
          const auditDraft = await json(
            await fetch(
              `${BASE}/v1/offices/${OFFICE}/cases/${caseId}/audit`,
              { headers: roleHeaders("office_admin") },
            ),
          );
          const draftTypes = (auditDraft.events ?? []).map((e) => e.type);
          const need = [
            "kb.draft.created",
            "kb.draft.approved",
            "kb.draft.synced",
          ];
          const missingDraft = need.filter((t) => !draftTypes.includes(t));
          if (missingDraft.length) {
            fail(`audit missing ${missingDraft.join(",")}`, draftTypes);
          } else {
            console.log(
              `OK policy draft promote→approve→sync — source=${approved.source.id}`,
            );
          }

          // Demo-honest path: default fixture chat must still cite synced policy.
          const citeChat = await json(
            await fetch(`${BASE}/v1/offices/${OFFICE}/chat`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                ...roleHeaders("customer"),
              },
              body: JSON.stringify({
                message:
                  "How soon are bond interest refunds issued in business days?",
                customerRef: "maya-policy-cite",
              }),
            }),
          );
          if (
            citeChat.outcome !== "grounded" ||
            !(citeChat.citations ?? []).length
          ) {
            fail(
              "synced policy should be citeable on default chat path",
              citeChat,
            );
          } else {
            const hay = JSON.stringify(citeChat.citations ?? []).toLowerCase();
            if (!/bond|refund|interest|five|5/.test(hay) &&
                !/bond|refund|interest|five|5/.test(
                  String(citeChat.reply ?? "").toLowerCase(),
                )) {
              fail(
                "synced policy citation/reply missing bond-interest content",
                citeChat,
              );
            } else {
              console.log("OK synced policy citeable on default chat path");
            }
          }
        }
      }
    }
  }

  // Customer cannot promote policy drafts
  const customerDraft = await fetch(
    `${BASE}/v1/offices/${OFFICE}/policy-drafts`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("customer"),
      },
      body: JSON.stringify({
        caseId,
        messageId: humanMsg.message?.id ?? "00000000-0000-4000-8000-000000000001",
      }),
    },
  );
  if (customerDraft.status !== 403) {
    fail("customer policy-draft create should be 403", await customerDraft.text());
  } else {
    console.log("OK customer policy-draft forbidden");
  }

  // 8) HITL release after takeover
  const release = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/cases/${caseId}/release`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("office_admin"),
      },
      body: JSON.stringify({
        actor: "office-admin",
        resolution: "handed_back",
      }),
    }),
  );
  if (!release.ok || release.resolution !== "handed_back") {
    fail("release failed", release);
  } else {
    const auditAfter = await json(
      await fetch(`${BASE}/v1/offices/${OFFICE}/cases/${caseId}/audit`, {
        headers: roleHeaders("office_admin"),
      }),
    );
    const afterTypes = (auditAfter.events ?? []).map((e) => e.type);
    if (!afterTypes.includes("hitl.release")) {
      fail("audit missing hitl.release", afterTypes);
    } else {
      console.log("OK hitl.release in audit (resolution=handed_back)");
    }
  }

  // 8) Office health aggregate (admin/ops) — not process /healthz alone
  const healthUnauth = await fetch(`${BASE}/v1/offices/${OFFICE}/health`);
  if (healthUnauth.status !== 401) {
    fail("office health expected 401 without auth", await healthUnauth.text());
  } else {
    console.log("OK office health unauthenticated → 401");
  }

  const healthCustomer = await fetch(`${BASE}/v1/offices/${OFFICE}/health`, {
    headers: roleHeaders("customer"),
  });
  if (healthCustomer.status !== 403) {
    fail(
      "office health expected 403 for customer",
      await healthCustomer.text(),
    );
  } else {
    console.log("OK office health customer forbidden");
  }

  const officeHealthRes = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/health`, {
      headers: roleHeaders("office_admin"),
    }),
  );
  const officeHealth = officeHealthRes.health;
  const checkIds = (officeHealth?.checks ?? [])
    .map((c) => c.id)
    .sort()
    .join(",");
  if (
    !officeHealth ||
    !["green", "orange", "red"].includes(officeHealth.overall) ||
    checkIds !== "agent,channels,knowledge,runtime"
  ) {
    fail("office health shape unexpected", officeHealthRes);
  } else {
    const byId = Object.fromEntries(
      (officeHealth.checks ?? []).map((c) => [c.id, c]),
    );
    if (byId.runtime?.tone !== "green") {
      fail("expected runtime green after smoke", byId.runtime);
    } else if (byId.knowledge?.tone !== "green") {
      fail("expected knowledge green (fixture handbook)", byId.knowledge);
    } else if (byId.agent?.tone !== "green") {
      fail("expected agent green after grounded/refused turns", byId.agent);
    } else if (!["green", "orange"].includes(byId.channels?.tone)) {
      // Default hire leaves SMS/email/WA as stub → orange is expected locally.
      fail("channels tone unexpected", byId.channels);
    } else {
      console.log(
        `OK office health overall=${officeHealth.overall} summary=${officeHealth.summary}`,
      );
    }
  }

  // 8b) Office workflows — list/templates + demo keyword match
  const wfCustomer = await fetch(`${BASE}/v1/offices/${OFFICE}/workflows`, {
    headers: roleHeaders("customer"),
  });
  if (wfCustomer.status !== 403) {
    fail("workflows list expected 403 for customer", await wfCustomer.text());
  } else {
    console.log("OK customer workflows forbidden");
  }

  const wfList = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/workflows`, {
      headers: roleHeaders("office_admin"),
    }),
  );
  if (!Array.isArray(wfList.workflows) || wfList.workflows.length < 1) {
    fail("expected seeded office workflows", wfList);
  }
  const demoWf = wfList.workflows.find(
    (w) => w.templateKey === "foundation.workflow_demo_ping",
  );
  if (!demoWf?.enabled) {
    fail("expected enabled demo workflow seed", wfList);
  }

  const wfTemplates = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/workflows/templates`, {
      headers: roleHeaders("office_admin"),
    }),
  );
  if (
    !Array.isArray(wfTemplates.templates) ||
    wfTemplates.templates.length < 3 ||
    !wfTemplates.templates.some((t) => String(t.source).startsWith("foundation"))
  ) {
    fail("expected workflow templates catalog", wfTemplates);
  } else {
    console.log(
      `OK workflows list=${wfList.workflows.length} templates=${wfTemplates.templates.length}`,
    );
  }

  const wfChat = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("customer"),
      },
      body: JSON.stringify({
        message: "Please run workflow-demo-ping for the office playbook",
        customerRef: "maya-workflow-demo",
      }),
    }),
  );
  if (!wfChat.caseId || !String(wfChat.reply || "").toLowerCase().includes("workflow")) {
    fail("workflow-demo-ping chat should match demo playbook", wfChat);
  }
  const wfAudit = await json(
    await fetch(
      `${BASE}/v1/offices/${OFFICE}/cases/${wfChat.caseId}/audit`,
      { headers: roleHeaders("office_admin") },
    ),
  );
  const matched = (wfAudit.events || []).some((e) => e.type === "workflow.matched");
  if (!matched) {
    fail("expected workflow.matched audit after demo ping", wfAudit);
  } else {
    console.log("OK workflow demo ping matched + audited");
  }

  // 9) Office metrics rollup (cite/refuse/escalate/HITL + open count)
  const metricsCustomer = await fetch(`${BASE}/v1/offices/${OFFICE}/metrics`, {
    headers: roleHeaders("customer"),
  });
  if (metricsCustomer.status !== 403) {
    fail(
      "office metrics expected 403 for customer",
      await metricsCustomer.text(),
    );
  } else {
    console.log("OK office metrics customer forbidden");
  }

  const metricsRes = await json(
    await fetch(`${BASE}/v1/offices/${OFFICE}/metrics`, {
      headers: roleHeaders("office_admin"),
    }),
  );
  const m = metricsRes.metrics;
  if (
    !m ||
    typeof m.rates?.citeRate !== "number" ||
    typeof m.openEscalations !== "number" ||
    m.totals?.answerTurns < 1 ||
    typeof m.rates?.spendCapPauseRate !== "number" ||
    typeof m.rates?.hardshipStopRate !== "number" ||
    typeof m.rates?.escalateToPolicyRate !== "number" ||
    typeof m.releaseResolutions !== "object"
  ) {
    fail("office metrics shape unexpected after smoke turns", metricsRes);
  } else {
    console.log(
      `OK office metrics cite=${m.rates.citeRate.toFixed(2)} refuse=${m.rates.refuseRate?.toFixed(2)} escalate=${m.rates.softEscalateRate?.toFixed(2)} HITL=${m.rates.hitlRate?.toFixed(2)} spend=${m.rates.spendCapPauseRate?.toFixed(2)} hardship=${m.rates.hardshipStopRate?.toFixed(2)} →policy=${m.rates.escalateToPolicyRate?.toFixed(2)} open=${m.openEscalations}`,
    );
  }

  if (process.exitCode) {
    console.error("\nM0 smoke FAILED");
  } else {
    console.log(
      "\nM0 smoke PASSED (mock LLM, fixture KB, portal+SMS+email, upload, policy-draft, SSE; Case/audit via healthz.persistence)",
    );
  }
}

async function main() {
  let child;
  if (!external) {
    child = spawn(
      "pnpm",
      ["--filter", "@ai-employee/api", "exec", "tsx", "src/index.ts"],
      {
        cwd: root,
        env: {
          ...process.env,
          LLM_MODE: process.env.LLM_MODE ?? "mock",
          KB_MODE: process.env.KB_MODE ?? "fixture",
          KB_STORE: process.env.KB_STORE ?? "memory",
          // Force in-memory Case/audit + outbox so smoke works without Compose Postgres.
          RUNTIME_STORE: process.env.RUNTIME_STORE ?? "memory",
          OUTBOX_MODE: process.env.OUTBOX_MODE ?? "memory",
          AUTH_MODE: process.env.AUTH_MODE ?? "dev",
          DEV_AUTH: process.env.DEV_AUTH ?? "1",
          API_PORT: String(PORT),
          // Avoid accidental DATABASE_URL from local .env flipping the API to Postgres.
          DATABASE_URL: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stdout.on("data", (d) => {
      if (process.env.SMOKE_VERBOSE === "1") process.stdout.write(d);
    });
    child.stderr.on("data", (d) => {
      if (process.env.SMOKE_VERBOSE === "1") process.stderr.write(d);
    });
  }

  try {
    await waitForHealth();
    await runChecks();
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  } finally {
    if (child && !child.killed) {
      child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 300));
      if (!child.killed) child.kill("SIGKILL");
    }
  }
}

main();
