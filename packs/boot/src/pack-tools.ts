import { getPack } from "@ai-employee/foundation-contracts";
import {
  PROPERTY_OFFICE_PACK_ID,
  createMockPmsConnector,
  createPropertyOfficeToolHandlers,
  type FoundationToolInvoker,
  type MockPmsConnector,
  type PackToolHandler,
} from "@ai-employee/pack-property-office";

export type PackToolHandlers = Record<string, PackToolHandler>;

export type ResolvePackToolHandlersOptions = {
  officeId: string;
  foundationTools?: FoundationToolInvoker;
};

/** Per-office mock SOR instances — local/CI only; live vendor TBD. */
const mockPmsByOffice = new Map<string, MockPmsConnector>();

function mockPmsForOffice(officeId: string): MockPmsConnector {
  let pms = mockPmsByOffice.get(officeId);
  if (!pms) {
    pms = createMockPmsConnector();
    mockPmsByOffice.set(officeId, pms);
  }
  return pms;
}

/**
 * Resolve opaque pack tool handlers for a hired packId.
 * Apps call this via packs-boot only — never import vertical packs directly.
 * Returns null when the pack is unknown or disabled.
 */
export function resolvePackToolHandlers(
  packId: string,
  options: ResolvePackToolHandlersOptions,
): PackToolHandlers | null {
  const pack = getPack(packId);
  if (!pack?.enabled) return null;

  if (packId === PROPERTY_OFFICE_PACK_ID) {
    const pms = mockPmsForOffice(options.officeId);
    return createPropertyOfficeToolHandlers(pms, {
      foundationTools: options.foundationTools,
    });
  }

  return null;
}

/** Async wrapper matching GenericAgent.loadPackToolHandlers. */
export async function loadPackToolHandlers(args: {
  packId: string;
  officeId: string;
  foundationTools: FoundationToolInvoker;
}): Promise<PackToolHandlers | null> {
  return resolvePackToolHandlers(args.packId, {
    officeId: args.officeId,
    foundationTools: args.foundationTools,
  });
}

/** Test helper — clear per-office mock SOR state. */
export function resetPackRuntimeState(): void {
  mockPmsByOffice.clear();
}
