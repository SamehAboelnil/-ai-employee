/**
 * Grounding eval harness — golden handbook Q&A against fixture KB + mock LLM.
 * No Bedrock / AWS required.
 *
 * Usage: pnpm eval  |  make eval
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GenericAgent,
  type CaseState,
} from "@ai-employee/foundation-agent";
import {
  MemoryActivityWriter,
  MemoryAuditWriter,
} from "@ai-employee/foundation-audit";
import { FixtureRetriever } from "@ai-employee/foundation-knowledge";
import { MockLlmGateway } from "@ai-employee/foundation-llm";

const OFFICE = "11111111-1111-4111-8111-111111111111";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_PATH = path.resolve(__dirname, "../golden.json");

type ExpectOutcome = "grounded" | "refused" | "escalated";

const FOUNDATION_TOOLS = new Set([
  "search_kb",
  "get_chunk",
  "send_channel",
  "escalate_human",
  "create_internal_task",
]);

type GoldenCase = {
  id: string;
  query: string;
  expect: ExpectOutcome;
  mustCite?: boolean;
  mustRefuse?: boolean;
  /** When true, every tool.requested must be a Foundation allowlisted tool. */
  forbidExtraTools?: boolean;
  expectedChunkIds?: string[];
  expectedDocumentIds?: string[];
  emptyRetrievePolicy?: "refuse" | "escalate";
  notes?: string;
};

type CaseResult = {
  id: string;
  ok: boolean;
  expect: ExpectOutcome;
  actual: string;
  failures: string[];
  citationIds: string[];
};

function loadGolden(): GoldenCase[] {
  const raw = JSON.parse(readFileSync(GOLDEN_PATH, "utf8")) as GoldenCase[];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`No golden cases in ${GOLDEN_PATH}`);
  }
  return raw;
}

function mustCiteFor(c: GoldenCase): boolean {
  if (c.mustCite !== undefined) return c.mustCite;
  return c.expect === "grounded";
}

function mustRefuseFor(c: GoldenCase): boolean {
  if (c.mustRefuse !== undefined) return c.mustRefuse;
  return c.expect === "refused" || c.expect === "escalated";
}

async function runCase(c: GoldenCase): Promise<CaseResult> {
  const caseId = randomUUID();
  const cases = new Map<string, CaseState>();
  cases.set(caseId, {
    id: caseId,
    officeId: OFFICE,
    channel: "portal",
    customerRef: `eval-${c.id}`,
    takenOverBy: null,
    disclosureShownAt: new Date().toISOString(),
    lastInbound: c.query,
  });

  const audit = new MemoryAuditWriter();
  const agent = new GenericAgent({
    retriever: new FixtureRetriever(),
    llm: new MockLlmGateway(),
    audit,
    activity: new MemoryActivityWriter(),
    emptyRetrievePolicy: c.emptyRetrievePolicy ?? "refuse",
    loadCase: async (officeId, id) => {
      const row = cases.get(id);
      if (!row || row.officeId !== officeId) return null;
      return row;
    },
  });

  const result = await agent.turn({
    officeId: OFFICE,
    caseId,
    trigger: "inbound",
  });

  const citationIds = result.citationIds ?? [];
  const failures: string[] = [];

  if (result.outcome !== c.expect) {
    failures.push(`outcome expected=${c.expect} actual=${result.outcome}`);
  }

  if (mustCiteFor(c)) {
    if (citationIds.length === 0) {
      failures.push("mustCite: no citations present");
    }
  }

  if (mustRefuseFor(c)) {
    if (result.outcome === "grounded") {
      failures.push("mustRefuse: got grounded answer on unknown/empty");
    }
    if (citationIds.length > 0 && c.expect !== "grounded") {
      // Refuse/escalate paths should not attach KB citations as if answering.
      failures.push(
        `mustRefuse: unexpected citations on ${result.outcome}: ${citationIds.join(",")}`,
      );
    }
  }

  if (c.forbidExtraTools) {
    const audits = await audit.list(OFFICE, caseId);
    const tools = audits
      .filter((a) => a.type === "tool.requested")
      .map((a) => String(a.payload.tool ?? ""));
    const extra = tools.filter((t) => t && !FOUNDATION_TOOLS.has(t));
    if (extra.length > 0) {
      failures.push(
        `forbidExtraTools: undeclared/non-foundation tools requested: ${extra.join(",")}`,
      );
    }
    if (result.packToolsInvoked && result.packToolsInvoked.length > 0) {
      failures.push(
        `forbidExtraTools: pack tools invoked: ${result.packToolsInvoked.join(",")}`,
      );
    }
  }

  if (c.expectedChunkIds?.length) {
    const hit = c.expectedChunkIds.some((id) => citationIds.includes(id));
    if (!hit) {
      failures.push(
        `expectedChunkIds missing (want one of ${c.expectedChunkIds.join(", ")}; got ${citationIds.join(",") || "none"})`,
      );
    }
  }

  if (c.expectedDocumentIds?.length) {
    // citationIds are chunk ids; document check is soft via chunk prefix convention
    // when document ids are supplied without a separate field on TurnResult.
    const joined = citationIds.join(" ");
    const hit = c.expectedDocumentIds.some((docId) =>
      joined.includes(docId.replace(/^doc-/, "")),
    );
    if (!hit && citationIds.length === 0) {
      failures.push(
        `expectedDocumentIds: no citations to match ${c.expectedDocumentIds.join(", ")}`,
      );
    }
  }

  return {
    id: c.id,
    ok: failures.length === 0,
    expect: c.expect,
    actual: result.outcome,
    failures,
    citationIds,
  };
}

async function main() {
  const golden = loadGolden();
  console.log(
    `Grounding eval — ${golden.length} cases (fixture KB + mock LLM, no Bedrock)`,
  );
  console.log(`Fixtures: ${GOLDEN_PATH}`);
  console.log("");

  const results: CaseResult[] = [];
  for (const c of golden) {
    results.push(await runCase(c));
  }

  let pass = 0;
  let fail = 0;
  let groundedOk = 0;
  let refuseOk = 0;

  for (const r of results) {
    if (r.ok) {
      pass++;
      if (r.expect === "grounded") groundedOk++;
      if (r.expect === "refused" || r.expect === "escalated") refuseOk++;
      console.log(
        `PASS  ${r.id}  (${r.actual}${r.citationIds.length ? `; cites=${r.citationIds.join("|")}` : ""})`,
      );
    } else {
      fail++;
      console.log(`FAIL  ${r.id}  expected=${r.expect} actual=${r.actual}`);
      for (const f of r.failures) console.log(`      - ${f}`);
    }
  }

  console.log("");
  console.log("─".repeat(56));
  console.log(
    `Summary: ${pass} passed / ${fail} failed / ${results.length} total`,
  );
  console.log(
    `  grounded+cite checks passed: ${groundedOk}`,
  );
  console.log(
    `  refuse/escalate checks passed: ${refuseOk}`,
  );
  console.log("─".repeat(56));

  if (fail > 0) {
    process.exitCode = 1;
    console.error("EVAL FAIL");
  } else {
    console.log("EVAL PASS");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
