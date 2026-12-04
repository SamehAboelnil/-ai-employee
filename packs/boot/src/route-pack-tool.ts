import { getPack } from "@ai-employee/foundation-contracts";
import { PROPERTY_OFFICE_PACK_ID } from "@ai-employee/pack-property-office";

export type PackToolRoute = {
  tool: string;
  input: Record<string, unknown>;
  reason?: string;
};

export type RoutePackToolArgs = {
  officeId: string;
  caseId: string;
  packId: string;
  query: string;
  channel?: string;
  customerRef?: string;
  availableTools: string[];
};

/** Handbook/FAQ phrasing — leave to cite-or-refuse, do not route pack tools. */
const FAQ_HINT =
  /\b(office\s+hours?|handbook|policy|policies|wifi|password|dress\s+code|public\s+holiday|disclosure|sla|service\s+level)\b/i;

/** Soft-collection / balance intent. */
const ARREARS_HINT =
  /\b(arrears|overdue|rent\s+(due|owing|balance)|balance\s+owing|owing|past\s+due|missed\s+rent)\b/i;

/** Enquiry / maintenance intake intent. */
const ENQUIRY_HINT =
  /\b(enquir|inquiry|complaint|please\s+log|log\s+(this|an|a)|leak|leaking|broken|repair|maintenance|plumber|electrician|hot\s*water|flood|blocked|help\s+with|update\s+my)\b/i;

/**
 * Demo-honest over-cap spend path (mock Chat → Live spend pause).
 * Phrases like "emergency plumber $900" / "over spend cap" route
 * `maintenance_note_create` with estimatedSpendAud above default cap.
 */
const SPEND_CAP_DEMO_HINT =
  /\b(over[- ]?(the[- ])?cap|spend[- ]?cap|emergency\s+plumber|quote\s+\$?\d{3,}|\$\s?(8|9)\d{2}|\$\s?1[0-9]{3,})\b/i;

/**
 * Host-side mid-turn pack tool router for mock/CI GenericAgent turns.
 * Property heuristics live here (packs-boot), not under foundation-*.
 */
export function routePackTool(
  args: RoutePackToolArgs,
): PackToolRoute | null {
  const pack = getPack(args.packId);
  if (!pack?.enabled) return null;

  const available = new Set(args.availableTools);
  if (available.size === 0) return null;

  const query = args.query.trim();
  if (!query || FAQ_HINT.test(query)) return null;

  if (args.packId === PROPERTY_OFFICE_PACK_ID) {
    return routePropertyOfficePackTool(args, available);
  }

  return null;
}

/** Async wrapper matching GenericAgent.routePackTool. */
export async function routePackToolTurn(
  args: RoutePackToolArgs,
): Promise<PackToolRoute | null> {
  return routePackTool(args);
}

function routePropertyOfficePackTool(
  args: RoutePackToolArgs,
  available: Set<string>,
): PackToolRoute | null {
  if (ARREARS_HINT.test(args.query) && available.has("arrears_soft_collect")) {
    const tenancyRef =
      args.customerRef?.trim() || `portal:${args.caseId.slice(0, 8)}`;
    return {
      tool: "arrears_soft_collect",
      reason: "arrears_keywords",
      input: {
        officeId: args.officeId,
        caseId: args.caseId,
        tenancyRef,
        inboundText: args.query,
        channel: args.channel,
        estimatedSpendAud: 0,
      },
    };
  }

  // Demo spend-cap path: route maintenance note over default $500 cap so
  // Live shows spend pause without hand-crafted tool posts.
  if (
    SPEND_CAP_DEMO_HINT.test(args.query) &&
    available.has("maintenance_note_create")
  ) {
    return {
      tool: "maintenance_note_create",
      reason: "spend_cap_demo",
      input: {
        officeId: args.officeId,
        caseId: args.caseId,
        enquiryId: "enq_mock_1",
        body: args.query,
        estimatedSpendAud: 900,
        spendCapAud: 500,
        // Omit autoApprove — pack demo default is pending HITL.
        dedupeKey: `turn:spend:${args.caseId}:${hashShort(args.query)}`,
      },
    };
  }

  if (ENQUIRY_HINT.test(args.query) && available.has("enquiry_intake")) {
    const subject =
      args.query.length > 80 ? `${args.query.slice(0, 77)}…` : args.query;
    return {
      tool: "enquiry_intake",
      reason: "enquiry_keywords",
      input: {
        officeId: args.officeId,
        subject,
        body: args.query,
        channel: args.channel,
        customerRef: args.customerRef,
        dedupeKey: `turn:${args.caseId}:${hashShort(args.query)}`,
      },
    };
  }

  return null;
}

function hashShort(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (h * 31 + text.charCodeAt(i)) >>> 0;
  }
  return h.toString(16).slice(0, 8);
}
