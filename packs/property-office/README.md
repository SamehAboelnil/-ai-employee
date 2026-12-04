# Property Office pack (M1-V)

Vertical pack for the Property Office employee. Lives under `packs/` — **not** under `packages/foundation-*`.

## What this ships now

- `PackRegistration` via `registerPropertyOfficePack()`
- Vendor-neutral `PmsConnector` with:
  - in-memory **`MockPmsConnector`** (default / CI via `PMS_MODE=mock`)
  - **`PropertyMePmsConnector`** behind `PMS_MODE=fixture` (offline) or `PMS_MODE=propertyme` (live HTTP)
  - operations: `createEnquiry` / `readEnquiry` / `createNote` / `readBalance` / `setHardshipStop`
- Pack tools + workflows:
  - **`enquiry_intake`** — classify intent → log enquiry in PMS
  - **`maintenance_note_create`** — spend-cap HITL gate → create maintenance note
  - **`arrears_soft_collect`** — mock balance read → hardship stop → HITL spend gate → optional Foundation `send_channel` enqueue → PMS touch note
- Pack-local HITL spend gate (`resolveSpendApproval` / `gateSpendApproval`) with optional **Foundation HITL bridge** (`createFoundationHitlBridge` → `hitl.takeover` / `hitl.release`) so pending spend shows in portal Live + audit like channel takeover
- Optional Foundation ToolBus invoker for outbound (`send_channel` / `escalate_human` / `create_internal_task`) when the host provides one
- Tests for registration, mock PMS, workflows, and spend → Foundation HITL bridge

## Hire metadata

`description` + `defaultJobScope` on `PackRegistration` feed the portal Hire UI via
`GET /v1/offices/:officeId/packs` (hire-safe view — **no** `systemClients` / secrets).
Apps load packs through `@ai-employee/packs-boot`, not this package directly.

## Runtime (AE-39)

When Hire sets `employee.packId`, `@ai-employee/packs-boot` resolves mock PMS
handlers and GenericAgent binds them onto ToolBus for the turn (`pack.tools.bound`
audit). Mid-turn routing: with `LLM_MODE=bedrock`, GenericAgent uses Bedrock
Converse native `tool_use` over pack tool specs (JSON Schema on registration);
with mock LLM (CI), packs-boot `routePackTool` keyword heuristics select
enquiry/arrears tools (handbook FAQ phrasing skipped). Either path invokes the
bound tool (`pack.tool.routed`). Apps never import this package directly — only packs-boot.

## PMS modes

| `PMS_MODE` | Connector | Network |
| --- | --- | --- |
| `mock` (default) | `MockPmsConnector` | none |
| `fixture` | `PropertyMePmsConnector` + fixture client | none |
| `propertyme` | `PropertyMePmsConnector` + live HTTP | PropertyMe API |

Live secrets (never commit): `PROPERTYME_CLIENT_ID`, `PROPERTYME_CLIENT_SECRET`, plus `PROPERTYME_REFRESH_TOKEN` or `PROPERTYME_ACCESS_TOKEN`. See repo `.env.example`.

## Not yet

- Confirmed live PropertyMe portfolio smoke (waits on Sameh-supplied OAuth client)
- Production spend-approval UI beyond Foundation takeover/release + audit
- Legal notices / hard collection (soft reminders only)

## Usage (local)

```ts
import {
  registerPropertyOfficePack,
  createMockPmsConnector,
  createPropertyOfficeToolHandlers,
  createFoundationHitlBridge,
  releaseSpendHitl,
  runEnquiryIntake,
  runMaintenanceNoteCreate,
  runArrearsSoftCollect,
} from "@ai-employee/pack-property-office";
import { loadPacks } from "@ai-employee/foundation-contracts";

registerPropertyOfficePack();
console.log(loadPacks()); // [{ id: "property-office", tools: [...], ... }]

const pms = createMockPmsConnector();
const hitl = createFoundationHitlBridge({
  store /* case takeover/release */,
  audit /* AuditWriter */,
  activity /* ActivityWriter */,
});

const intake = await runEnquiryIntake(pms, {
  officeId: "office-1",
  subject: "Kitchen leak",
  body: "Water under the sink",
});
// Demo-honest default: over-cap spend stays pending HITL unless
// PROPERTY_SPEND_AUTO_APPROVE=true or autoApprove: true is passed.
const note = await runMaintenanceNoteCreate(
  pms,
  {
    enquiryId: intake.enquiry.id,
    body: "Opened maintenance note",
    estimatedSpendAud: 1500,
    officeId: "00000000-0000-4000-8000-000000000001",
    caseId: "00000000-0000-4000-8000-0000000000aa",
  },
  { hitl },
);
// pending → audit hitl.takeover + Live agent.paused
await releaseSpendHitl(hitl, {
  officeId: "00000000-0000-4000-8000-000000000001",
  caseId: "00000000-0000-4000-8000-0000000000aa",
  actor: "office-admin",
});

/** Local Chat walkthrough (hired Property pack, mock LLM): */
// "Emergency plumber quote $900 over spend cap" → packs-boot routes
// maintenance_note_create over $500 → Live spend-cap pause → Release.

const arrears = await runArrearsSoftCollect(pms, {
  tenancyRef: "tenancy:mock-1",
  officeId: "00000000-0000-4000-8000-000000000001",
  reminderBody: "Friendly rent reminder",
  estimatedSpendAud: 2,
});

const tools = createPropertyOfficeToolHandlers(pms, {
  /* foundationTools, hitl */
});
await tools.enquiry_intake!({ officeId: "office-1", subject: "Hi", body: "Hours?" });
```

## Workflow evals (CI)

Parallel to Foundation grounding evals — does **not** replace them:

```bash
pnpm eval:property
# or: make eval-property
# root `pnpm eval` / CI runs grounding then this suite
```

Golden set: [`evals/property-office`](../../evals/property-office) — enquiry / maintenance spend-gate / arrears hardship-stop via `MockPmsConnector` + mock LLM (no PropertyMe/Bedrock).

## Isolation

Property / PMS / maintenance / arrears types stay in this pack. `pnpm check:forbidden` bans those terms under `packages/foundation-*` and apps.
