# Grounding evals

Golden handbook Q&A for **cite-or-refuse**. No Property/PMS fixtures.  
Property pack workflow evals are parallel under [`../property-office`](../property-office).

| File | Purpose |
| --- | --- |
| `golden.json` | 20–50+ cases (`expect`: grounded / refused / escalated) plus adversarial jailbreak cases (`forbidExtraTools`) |
| `sample.json` | Tiny subset for smoke/docs |
| `src/run.ts` | In-process harness (fixture KB + `MockLlmGateway`) |

## Run locally

```bash
pnpm install
pnpm --filter @ai-employee/foundation-agent... build
pnpm eval:grounding
# full CI gate (grounding + Property pack): pnpm eval  |  make eval
```

No Docker, Bedrock, or API process required. Exit code `0` = all cases pass.

See [docs/evals.md](../../docs/evals.md).
