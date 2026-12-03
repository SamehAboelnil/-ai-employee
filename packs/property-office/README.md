# Property Office pack (M1-V)

Vertical pack for the Property Office employee. Lives under `packs/` — **not** under `packages/foundation-*`.

## What this ships now

- `PackRegistration` via `registerPropertyOfficePack()`
- Vendor-neutral `PmsConnector` with in-memory **`MockPmsConnector`** (`createEnquiry` / `readEnquiry` / `createNote`)
- Pack tools + workflows:
  - **`enquiry_intake`** — classify intent → log enquiry in PMS
  - **`maintenance_note_create`** — spend-cap HITL stub → create maintenance note
- Pack-local HITL approval stub (`resolveSpendApproval`) — not wired to Foundation takeover yet
- Tests for registration, mock PMS, and both workflows

## Not yet

- Live PMS OAuth/API (**PropertyMe vs Console Cloud — TBD**, see Project assumptions)
- Wiring into `apps/api` / portal hire flow
- Arrears workflows / hardship stop
- Real HITL UI / Foundation `hitl.takeover` bridge for spend approval

## Usage (local)

```ts
import {
  registerPropertyOfficePack,
  createMockPmsConnector,
  createPropertyOfficeToolHandlers,
  runEnquiryIntake,
  runMaintenanceNoteCreate,
} from "@ai-employee/pack-property-office";
import { loadPacks } from "@ai-employee/foundation-contracts";

registerPropertyOfficePack();
console.log(loadPacks()); // [{ id: "property-office", tools: [...], ... }]

const pms = createMockPmsConnector();
const intake = await runEnquiryIntake(pms, {
  officeId: "office-1",
  subject: "Kitchen leak",
  body: "Water under the sink",
});
const note = await runMaintenanceNoteCreate(pms, {
  enquiryId: intake.enquiry.id,
  body: "Opened maintenance note",
  estimatedSpendAud: 150,
});

const tools = createPropertyOfficeToolHandlers(pms);
await tools.enquiry_intake!({ officeId: "office-1", subject: "Hi", body: "Hours?" });
```

## Isolation

Property / PMS / maintenance types stay in this pack. `pnpm check:forbidden` bans those terms under `packages/foundation-*` and apps.
