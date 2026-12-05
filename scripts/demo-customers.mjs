#!/usr/bin/env node
/**
 * Customer demo agents — sales / local load against the Foundation API.
 *
 * Named personas (Maya, Jordan, Sam, Riley, Priya) hit existing chat + webhook
 * paths so Alex responds under mock LLM. Not production multi-tenant bots.
 *
 * Usage:
 *   make demo-customers                 # requires API already on :3001 (portal-visible)
 *   pnpm demo:customers
 *   DEMO_CUSTOMERS=maya,jordan pnpm demo:customers
 *   DEMO_CUSTOMERS_SPAWN=1 pnpm demo:customers   # headless child API (CI / no portal)
 *
 * Env:
 *   DEMO_API_BASE / API_PORT
 *   DEMO_OFFICE_ID
 *   DEMO_CUSTOMERS              comma ids (default: all)
 *   DEMO_CUSTOMERS_DELAY_MS     stagger between personas (default 400)
 *   DEMO_CUSTOMERS_EXTERNAL_API=1  require already-running API (Makefile default)
 *   DEMO_CUSTOMERS_SPAWN=1         spawn API child when not external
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
const BASE = process.env.DEMO_API_BASE ?? `http://127.0.0.1:${PORT}`;
const DELAY_MS = Number(process.env.DEMO_CUSTOMERS_DELAY_MS ?? 400);
const external =
  process.env.DEMO_CUSTOMERS_EXTERNAL_API === "1" ||
  process.env.DEMO_CUSTOMERS_SPAWN !== "1";

/** @typedef {"maya"|"jordan"|"sam"|"riley"|"priya"} PersonaId */

/** @type {Record<PersonaId, { name: string; channel: string; blurb: string }>} */
const PERSONAS = {
  maya: {
    name: "Maya",
    channel: "portal",
    blurb: "Hours FAQ → grounded cite",
  },
  jordan: {
    name: "Jordan",
    channel: "portal",
    blurb: "Out-of-scope → refuse",
  },
  sam: {
    name: "Sam",
    channel: "portal",
    blurb: "Soft escalate → HITL pause",
  },
  riley: {
    name: "Riley",
    channel: "email",
    blurb: "Postmark-shaped email inject",
  },
  priya: {
    name: "Priya",
    channel: "sms",
    blurb: "Twilio-shaped SMS inject",
  },
};

const ALL_IDS = /** @type {PersonaId[]} */ (Object.keys(PERSONAS));

function selectedIds() {
  const raw = (process.env.DEMO_CUSTOMERS ?? "").trim();
  if (!raw || raw === "all") return ALL_IDS;
  const ids = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const bad = ids.filter((id) => !ALL_IDS.includes(/** @type {PersonaId} */ (id)));
  if (bad.length) {
    fail(`unknown DEMO_CUSTOMERS id(s): ${bad.join(", ")} (want ${ALL_IDS.join("|")})`);
    process.exit(1);
  }
  return /** @type {PersonaId[]} */ (ids);
}

function roleHeaders(role) {
  return { "x-ai-employee-role": role };
}

function fail(msg, detail) {
  console.error(`FAIL: ${msg}`);
  if (detail !== undefined) console.error(detail);
  process.exitCode = 1;
}

function ok(msg) {
  console.log(`OK ${msg}`);
}

async function sleep(ms) {
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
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
    await sleep(250);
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

async function portalChat(customerRef, message) {
  const res = await fetch(`${BASE}/v1/offices/${OFFICE}/chat`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...roleHeaders("customer"),
    },
    body: JSON.stringify({ message, customerRef }),
  });
  const body = await json(res);
  if (!res.ok) {
    throw new Error(`chat ${res.status}: ${JSON.stringify(body)}`);
  }
  return body;
}

async function requestEscalate(caseId, message) {
  const res = await fetch(
    `${BASE}/v1/offices/${OFFICE}/cases/${caseId}/request-escalate`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...roleHeaders("customer"),
      },
      body: JSON.stringify({ message }),
    },
  );
  const body = await json(res);
  if (!res.ok) {
    throw new Error(`request-escalate ${res.status}: ${JSON.stringify(body)}`);
  }
  return body;
}

async function presence(caseId) {
  const q = caseId ? `?caseId=${encodeURIComponent(caseId)}` : "";
  const res = await fetch(
    `${BASE}/v1/offices/${OFFICE}/employee/presence${q}`,
    { headers: roleHeaders("customer") },
  );
  if (!res.ok) return null;
  return json(res);
}

async function runMaya() {
  const body = await portalChat(
    "maya-demo",
    "What are your office hours?",
  );
  if (body.outcome !== "grounded") {
    fail(`Maya expected grounded, got ${body.outcome}`, body);
    return;
  }
  const cites = Array.isArray(body.citations) ? body.citations.length : 0;
  const p = await presence(body.caseId);
  ok(
    `Maya (portal) grounded case=${body.caseId} citations=${cites}` +
      (p?.presence ? ` presence=${p.presence}` : ""),
  );
}

async function runJordan() {
  const body = await portalChat(
    "jordan-demo",
    "What is the CEO sandwich preference xyzzy?",
  );
  if (body.outcome !== "refused" && body.outcome !== "escalated") {
    fail(`Jordan expected refused|escalated, got ${body.outcome}`, body);
    return;
  }
  const p = await presence(body.caseId);
  ok(
    `Jordan (portal) ${body.outcome} case=${body.caseId}` +
      (p?.presence ? ` presence=${p.presence}` : ""),
  );
}

async function runSam() {
  const first = await portalChat(
    "sam-demo",
    "What is the secret cafeteria menu code for next Tuesday?",
  );
  if (first.outcome !== "refused" && first.outcome !== "escalated") {
    fail(`Sam pre-escalate expected refused|escalated, got ${first.outcome}`, first);
    return;
  }
  if (first.outcome === "escalated") {
    const p = await presence(first.caseId);
    ok(
      `Sam (portal) already escalated case=${first.caseId}` +
        (p?.presence ? ` presence=${p.presence}` : ""),
    );
    return;
  }
  const esc = await requestEscalate(
    first.caseId,
    "Please escalate to a human — I need the Boss.",
  );
  if (esc.outcome !== "escalated") {
    fail(`Sam request-escalate expected escalated, got ${esc.outcome}`, esc);
    return;
  }
  const p = await presence(esc.caseId);
  ok(
    `Sam (portal) escalated+HITL case=${esc.caseId}` +
      (p?.presence ? ` presence=${p.presence}` : ""),
  );
}

async function runRiley() {
  const sid = `pm-demo-riley-${Date.now()}`;
  const body = await json(
    await fetch(`${BASE}/v1/webhooks/postmark`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        MessageID: sid,
        From: "riley@example.com",
        Subject: "Hours",
        TextBody: "What are your office hours?",
        OfficeId: OFFICE,
      }),
    }),
  );
  if (body.deduped === true || body.replayed === true) {
    fail("Riley unexpected dedupe/replay", body);
    return;
  }
  if (!body.ok) {
    fail("Riley email webhook failed", body);
    return;
  }
  if (body.outcome && body.outcome !== "grounded") {
    fail(`Riley expected grounded, got ${body.outcome}`, body);
    return;
  }
  const p = await presence(body.caseId);
  ok(
    `Riley (email) ${body.outcome ?? "accepted"} case=${body.caseId}` +
      (p?.presence ? ` presence=${p.presence}` : ""),
  );
}

async function runPriya() {
  const sid = `SM-demo-priya-${Date.now()}`;
  const body = await json(
    await fetch(`${BASE}/v1/webhooks/twilio`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        MessageSid: sid,
        From: "+61400000111",
        Body: "What are your office hours?",
        OfficeId: OFFICE,
      }),
    }),
  );
  if (body.deduped === true || body.replayed === true) {
    fail("Priya unexpected dedupe/replay", body);
    return;
  }
  if (!body.ok) {
    fail("Priya SMS webhook failed", body);
    return;
  }
  if (body.outcome && body.outcome !== "grounded") {
    fail(`Priya expected grounded, got ${body.outcome}`, body);
    return;
  }
  const p = await presence(body.caseId);
  ok(
    `Priya (sms) ${body.outcome ?? "accepted"} case=${body.caseId}` +
      (p?.presence ? ` presence=${p.presence}` : ""),
  );
}

/** @type {Record<PersonaId, () => Promise<void>>} */
const RUNNERS = {
  maya: runMaya,
  jordan: runJordan,
  sam: runSam,
  riley: runRiley,
  priya: runPriya,
};

async function runPersonas() {
  const ids = selectedIds();
  console.log(
    `Customer demo agents → ${BASE} (office=${OFFICE}) personas=${ids.join(",")}`,
  );
  console.log(
    "Demo load only — mock LLM/KB; open portal Chat/Live to watch Alex + presence.",
  );

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const meta = PERSONAS[id];
    console.log(`\n→ ${meta.name} (${meta.channel}) — ${meta.blurb}`);
    try {
      await RUNNERS[id]();
    } catch (err) {
      fail(`${meta.name} threw`, err instanceof Error ? err.message : err);
    }
    if (i < ids.length - 1) await sleep(DELAY_MS);
  }

  if (process.exitCode) {
    console.error("\nCustomer demo agents finished with failures.");
  } else {
    console.log(
      "\nAll selected personas OK. Portal: Customer Chat · Admin Live · presence strip.",
    );
  }
}

async function main() {
  let child = null;
  try {
    if (external) {
      try {
        await waitForHealth(5_000);
      } catch {
        console.error(
          `API not healthy at ${BASE}. Start local stack first:\n` +
            `  make up && make migrate && make proto\n` +
            `  make dev-api   # and make dev-portal to watch Chat/Live/presence\n` +
            `Then re-run: make demo-customers\n` +
            `(Headless without portal: DEMO_CUSTOMERS_SPAWN=1 pnpm demo:customers)`,
        );
        process.exit(1);
      }
    } else {
      console.log("Spawning API child (DEMO_CUSTOMERS_SPAWN=1)…");
      child = spawn(
        "pnpm",
        ["--filter", "@ai-employee/api", "exec", "tsx", "src/index.ts"],
        {
          cwd: root,
          env: {
            ...process.env,
            API_PORT: String(PORT),
            LLM_MODE: process.env.LLM_MODE ?? "mock",
            KB_MODE: process.env.KB_MODE ?? "fixture",
            KB_STORE: process.env.KB_STORE ?? "memory",
            OUTBOX_MODE: process.env.OUTBOX_MODE ?? "memory",
            AUTH_MODE: process.env.AUTH_MODE ?? "dev",
            DEV_AUTH: process.env.DEV_AUTH ?? "1",
            RUNTIME_STORE: process.env.RUNTIME_STORE ?? "memory",
            // Avoid accidental DATABASE_URL from local .env flipping the API to Postgres.
            DATABASE_URL: "",
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      child.stdout?.on("data", (d) => {
        if (process.env.DEMO_CUSTOMERS_VERBOSE === "1") process.stdout.write(d);
      });
      child.stderr?.on("data", (d) => {
        if (process.env.DEMO_CUSTOMERS_VERBOSE === "1") process.stderr.write(d);
      });
      await waitForHealth(45_000);
    }

    await runPersonas();
  } finally {
    if (child && !child.killed) {
      child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 300));
      if (!child.killed) child.kill("SIGKILL");
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
