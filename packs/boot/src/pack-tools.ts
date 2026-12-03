import { getPack } from "@ai-employee/foundation-contracts";
import {
  PROPERTY_OFFICE_PACK_ID,
  createFoundationHitlBridge,
  createOfficeScopedMockPms,
  createPropertyOfficeToolHandlers,
  type CreateFoundationHitlBridgeOptions,
  type FoundationHitlBridge,
  type FoundationToolInvoker,
  type MockPmsConnector,
  type PackToolHandler,
} from "@ai-employee/pack-property-office";

export type PackToolHandlers = Record<string, PackToolHandler>;

/** Duck-typed sinks apps pass so packs-boot can build FoundationHitlBridge. */
export type PackHitlSinks = CreateFoundationHitlBridgeOptions;

export type ResolvePackToolHandlersOptions = {
  officeId: string;
  /** Foundation ToolBus invoker (`send_channel` et al.). Host agent path always supplies this. */
  foundationTools?: FoundationToolInvoker;
  /**
   * Pre-built HITL bridge (tests). When absent, `hitlSinks` builds one via
   * createFoundationHitlBridge so spend gates hit Live/audit.
   */
  hitl?: FoundationHitlBridge;
  /** Host store/audit/activity sinks — preferred apps injection path. */
  hitlSinks?: PackHitlSinks;
};

/** Per-office mock SOR instances — local/CI only; live vendor TBD. */
const mockPmsByOffice = new Map<string, MockPmsConnector>();

function mockPmsForOffice(officeId: string): MockPmsConnector {
  let pms = mockPmsByOffice.get(officeId);
  if (!pms) {
    pms = createOfficeScopedMockPms(officeId);
    mockPmsByOffice.set(officeId, pms);
  }
  return pms;
}

function resolveHitlBridge(
  options: ResolvePackToolHandlersOptions,
): FoundationHitlBridge | undefined {
  if (options.hitl) return options.hitl;
  if (options.hitlSinks) return createFoundationHitlBridge(options.hitlSinks);
  return undefined;
}

/**
 * Resolve opaque pack tool handlers for a hired packId.
 * Apps call this via packs-boot only — never import vertical packs directly.
 * Returns null when the pack is unknown or disabled.
 *
 * Host path (apps/api): always pass `foundationTools` + `hitlSinks` so
 * Property spend gates and arrears reminders use Live/audit + channels.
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
      hitl: resolveHitlBridge(options),
    });
  }

  return null;
}

/** Async wrapper matching GenericAgent.loadPackToolHandlers (+ host HITL sinks). */
export async function loadPackToolHandlers(args: {
  packId: string;
  officeId: string;
  foundationTools: FoundationToolInvoker;
  hitl?: FoundationHitlBridge;
  hitlSinks?: PackHitlSinks;
}): Promise<PackToolHandlers | null> {
  return resolvePackToolHandlers(args.packId, {
    officeId: args.officeId,
    foundationTools: args.foundationTools,
    hitl: args.hitl,
    hitlSinks: args.hitlSinks,
  });
}

/** Test helper — clear per-office mock SOR state. */
export function resetPackRuntimeState(): void {
  mockPmsByOffice.clear();
}
