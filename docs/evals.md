# Grounding evals (Foundation M0)

Local harness for **cite-or-refuse** over the fixture office handbook. Uses `FixtureRetriever` + `MockLlmGateway` in-process — **no Bedrock, Docker, or running API**.

## Quick run

```bash
pnpm install
pnpm --filter @ai-employee/foundation-agent... build   # once (or after package changes)
pnpm eval
# equivalent: make eval
```

Expect a per-case `PASS`/`FAIL` list and a summary:

```text
Summary: N passed / 0 failed / N total
  grounded+cite checks passed: …
  refuse/escalate checks passed: …
EVAL PASS
```

Non-zero exit code on any failure.

## What is checked

| Expectation | Pass when |
| --- | --- |
| `grounded` + `mustCite` | `outcome === "grounded"` **and** ≥1 citation id |
| `expectedChunkIds` | At least one expected chunk appears in `citationIds` |
| `refused` / `mustRefuse` | `outcome === "refused"` and no citations |
| `escalated` | `outcome === "escalated"` with `emptyRetrievePolicy: "escalate"` |

## Fixtures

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

## CI note

**M1-F:** `.github/workflows/ci.yml` runs `pnpm eval` after `pnpm test` and **fails the build** on any golden regression. Still fixture KB + mock LLM — no Docker/AWS.

## Related

- Local demo + smoke: [local-dev.md](./local-dev.md)
- `pnpm smoke` exercises live API paths; `pnpm eval` exercises the golden set offline
