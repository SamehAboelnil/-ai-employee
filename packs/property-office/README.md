# Property Office pack (M1-V)

Vertical pack for the Property Office employee. Lives under `packs/` — **not** under `packages/foundation-*`.

## What this ships now

- `PackRegistration` via `registerPropertyOfficePack()`
- Vendor-neutral `PmsConnector` with in-memory **`MockPmsConnector`** (`createEnquiry` / `readEnquiry` / `createNote` / `readBalance` / `setHardshipStop`)
- Pack tools + workflows:
  - **`enquiry_intake`** — classify intent → log enquiry in PMS
  - **`maintenance_note_create`** — spend-cap HITL stub → create maintenance note
  - **`arrears_soft_collect`** — mock balance read → hardship stop → HITL spend stub → optional Foundation `send_channel` enqueue → PMS touch note
- Pack-local HITL approval stub (`resolveSpendApproval`) — not wired to Foundation takeover yet
- Optional Foundation ToolBus invoker for outbound (`send_channel` / `escalate_human` / `create_internal_task`) when the host provides one
- Tests for registration, mock PMS, and all three workflows

## Hire metadata

`description` + `defaultJobScope` on `PackRegistration` feed the portal Hire UI via
`GET /v1/offices/:officeId/packs` (hire-safe view — **no** `systemClients` / secrets).
Apps load packs through `@ai-employee/packs-boot`, not this package directly.

## Not yet

- Live PMS OAuth/API (**PropertyMe vs Console Cloud — TBD**, see Project assumptions)
- Bridging pack tools into GenericAgent turns (hire selects `packId` only)
- Real HITL UI / Foundation `hitl.takeover` bridge for spend approval
- Legal notices / hard collection (soft reminders only)

## Usage (local)

```ts
import {
  registerPropertyOfficePack,
  createMockPmsConnector,
  createPropertyOfficeToolHandlers,
  runEnquiryIntake,
  runMaintenanceNoteCreate,
  runArrearsSoftCollect,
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

const arrears = await runArrearsSoftCollect(pms, {
  tenancyRef: "tenancy:mock-1",
  officeId: "00000000-0000-4000-8000-000000000001",
  reminderBody: "Friendly rent reminder",
  estimatedSpendAud: 2,
});

const tools = createPropertyOfficeToolHandlers(pms /*, { foundationTools } */);
await tools.enquiry_intake!({ officeId: "office-1", subject: "Hi", body: "Hours?" });
```

## Isolation

Property / PMS / maintenance / arrears types stay in this pack. `pnpm check:forbidden` bans those terms under `packages/foundation-*` and apps.
