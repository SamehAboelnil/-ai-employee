# Property Office pack (M1-V scaffold)

Vertical pack for the Property Office employee. Lives under `packs/` — **not** under `packages/foundation-*`.

## What this ships now

- `PackRegistration` via `registerPropertyOfficePack()`
- Vendor-neutral `PmsConnector` with **stub** `readEnquiry` / `createNote`
- Pack-local tests that the pack registers into Foundation’s registry

## Not yet

- Live PMS OAuth/API (PropertyMe vs Console Cloud — **TBD**, see assumptions)
- Wiring into `apps/api` / portal hire flow
- Maintenance / arrears workflows

## Usage (local)

```ts
import { registerPropertyOfficePack } from "@ai-employee/pack-property-office";
import { loadPacks } from "@ai-employee/foundation-contracts";

registerPropertyOfficePack();
console.log(loadPacks()); // [{ id: "property-office", ... }]
```
