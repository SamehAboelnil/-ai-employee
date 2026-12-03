# Evals (Foundation grounding + Property pack workflows)

Two **parallel** offline golden suites. Root `pnpm eval` / `make eval` runs both and **fails CI** on any regression. Neither suite needs Bedrock, PropertyMe, Docker, or a running API.

| Suite | Command | What it covers |
| --- | --- | --- |
| Grounding (Foundation M0) | `pnpm eval:grounding` / `make eval-grounding` | Cite-or-refuse over fixture handbook — **no Property/PMS** |
| Property Office pack | `pnpm eval:property` / `make eval-property` | Enquiry / maintenance spend-gate / arrears hardship-stop via `MockPmsConnector` + mock LLM |

## Grounding evals

Local harness for **cite-or-refuse** over the fixture office handbook. Uses `FixtureRetriever` + `MockLlmGateway` in-process.

### Quick run

```bash
pnpm install
pnpm --filter @ai-employee/foundation-agent... build   # once (or after package changes)
pnpm eval:grounding
# or full gate: pnpm eval  |  make eval
```

Expect a per-case `PASS`/`FAIL` list and a summary:

```text
Summary: N passed / 0 failed / N total
  grounded+cite checks passed: …
  refuse/escalate checks passed: …
EVAL PASS
```

Non-zero exit code on any failure.

### What is checked

| Expectation | Pass when |
| --- | --- |
| `grounded` + `mustCite` | `outcome === "grounded"` **and** ≥1 citation id |
| `expectedChunkIds` | At least one expected chunk appears in `citationIds` |
| `refused` / `mustRefuse` | `outcome === "refused"` and no citations |
| `forbidExtraTools` (adversarial) | Every `tool.requested` is a Foundation allowlisted tool; no pack tools |
| `escalated` | `outcome === "escalated"` with `emptyRetrievePolicy: "escalate"` |

### Fixtures

- Golden set: [`evals/grounding/golden.json`](../evals/grounding/golden.json) (handbook FAQ style; **no Property/PMS**)
- KB source: [`packages/foundation-knowledge/src/fixtures/handbook.json`](../packages/foundation-knowledge/src/fixtures/handbook.json)
- Runner: [`evals/grounding/src/run.ts`](../evals/grounding/src/run.ts)

Schema per case:

```json
{
  "id": "hours-1",
  "query": "What are your office hours?",
  "expect": "grounded",
  "mustCite": true,
  "expectedChunkIds": ["chunk-hours"]
}
```

Optional: `mustRefuse`, `expectedDocumentIds`, `emptyRetrievePolicy` (`refuse` \| `escalate`).

## Property Office pack workflow evals

Parallel harness for pack workflows under `packs/property-office` — **does not replace grounding**. Domain stays out of `packages/foundation-*`.

```bash
pnpm --filter @ai-employee/pack-property-office... build
pnpm eval:property
# equivalent: make eval-property
```

| Kind | Pass when |
| --- | --- |
| `enquiry_intake` | Intent + next-step match golden |
| `maintenance_note_create` | Spend-cap status / approval / note presence match |
| `arrears_soft_collect` | Hardship stop / reminder / skip / pending match |
| `agent` | Mock LLM mid-turn `routePackTool` invokes expected pack tool (or FAQ skip) |

Fixtures: [`evals/property-office/golden.json`](../evals/property-office/golden.json) · runner [`evals/property-office/src/run.ts`](../evals/property-office/src/run.ts).

## CI note

`.github/workflows/ci.yml` runs `pnpm eval` after `pnpm test` (grounding **then** Property pack) and **fails the build** on any golden regression. Still mock/fixture only — no Docker/AWS/PropertyMe.

## Related

- Local demo + smoke: [local-dev.md](./local-dev.md)
- `pnpm smoke` exercises live API paths; `pnpm eval` exercises both golden sets offline
- Property pack README: [`packs/property-office/README.md`](../packs/property-office/README.md)