import { registerPropertyOfficePack } from "@ai-employee/pack-property-office";
import type { PackRegistration } from "@ai-employee/foundation-contracts";

export {
  loadPackToolHandlers,
  resetPackRuntimeState,
  resolvePackToolHandlers,
  type PackHitlSinks,
  type PackToolHandlers,
  type ResolvePackToolHandlersOptions,
} from "./pack-tools.js";

export {
  routePackTool,
  routePackToolTurn,
  type PackToolRoute,
  type RoutePackToolArgs,
} from "./route-pack-tool.js";

export {
  createFoundationHitlBridge,
  releaseSpendHitl,
  type FoundationHitlBridge,
} from "@ai-employee/pack-property-office";

export { listWorkflowTemplates } from "./workflow-templates.js";

/**
 * Register enabled vertical packs into the Foundation registry.
 * Apps import this package (not individual verticals) so foundation paths
 * stay free of vertical domain terms under check:forbidden.
 */
export function registerEnabledPacks(): PackRegistration[] {
  return [registerPropertyOfficePack({ enabled: true })];
}
