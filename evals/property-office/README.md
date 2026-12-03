# Property Office pack workflow evals

Golden suite for Property Office pack workflows — **parallel** to Foundation grounding evals (does not replace them).

Uses in-process `MockPmsConnector` + `MockLlmGateway` — **no PropertyMe, Bedrock, Docker, or live API**.

## Quick run

```bash
pnpm install
pnpm --filter @ai-employee/pack-property-office... build
pnpm eval:property
# or: make eval-property
```

Root `pnpm eval` / `make eval` runs grounding **then** this suite. CI fails on any regression.

## What is checked

| Kind | Coverage |
| --- | --- |
| `workflow` / `enquiry_intake` | Intent classify → PMS create → next step |
| `workflow` / `maintenance_note_create` | Spend-cap HITL gate (under / pending / auto-approve) |
| `workflow` / `arrears_soft_collect` | Hardship stop, reminder logged-only, spend pending, skip current |
| `agent` | Mock LLM mid-turn `routePackTool` → pack invoke (enquiry / hardship); FAQ skip |

## Fixtures

- Golden set: [`golden.json`](./golden.json)
- Runner: [`src/run.ts`](./src/run.ts)
- Pack code: `packs/property-office` (Property domain stays out of `packages/foundation-*`)

## Related

- Grounding evals: [`../grounding`](../grounding) · [`docs/evals.md`](../../docs/evals.md)
