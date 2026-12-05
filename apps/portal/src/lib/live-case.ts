/**
 * Live UX clarity — which case, which human (HITL), which customer persona.
 * Mirrors apps/api live-case-clarity for portal-only consumers.
 */

export type LiveCaseListItem = {
  id: string;
  channel: string;
  customerRef: string;
  takenOverBy: string | null;
  takenOverByLabel?: string | null;
  persona?: string | null;
  title?: string;
  messageCount: number;
};

/** Short human label for HITL actor — Boss / Office Admin. */
export function hitlHumanLabel(
  takenOverBy: string | null | undefined,
): string | null {
  if (!takenOverBy) return null;
  const actor = takenOverBy.trim().toLowerCase();
  if (!actor) return null;
  if (actor === "office-admin" || actor.startsWith("office-admin")) {
    return "Office Admin";
  }
  if (actor === "ops" || actor.startsWith("ops")) {
    return "Boss";
  }
  if (actor === "escalate-hitl" || actor.includes("escalat")) {
    return "Boss";
  }
  if (actor === "spend-hitl" || actor.startsWith("spend-")) {
    return "Office Admin";
  }
  return "Boss";
}

const PERSONA_BY_REF: Record<string, string> = {
  maya: "Maya",
  "maya-demo": "Maya",
  jordan: "Jordan",
  "jordan-demo": "Jordan",
  sam: "Sam",
  "sam-demo": "Sam",
  riley: "Riley",
  priya: "Priya",
};

export function customerPersonaLabel(
  customerRef: string | null | undefined,
): string | null {
  if (!customerRef) return null;
  const raw = customerRef.trim();
  if (!raw) return null;
  const key = raw.toLowerCase();
  if (PERSONA_BY_REF[key]) return PERSONA_BY_REF[key]!;
  if (raw.includes("@")) {
    const local = raw.split("@")[0] ?? raw;
    const known = PERSONA_BY_REF[local.toLowerCase()];
    if (known) return known;
    return local.charAt(0).toUpperCase() + local.slice(1);
  }
  if (/^\+?\d+$/.test(raw.replace(/[\s-]/g, ""))) {
    return "Priya";
  }
  if (/^[a-z][a-z0-9_-]{1,32}$/i.test(raw)) {
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  }
  return null;
}

export function caseTitle(input: {
  customerRef: string;
  channel: string;
  persona?: string | null;
}): string {
  const who =
    input.persona ?? customerPersonaLabel(input.customerRef) ?? input.customerRef;
  return `${who} · ${input.channel}`;
}

/** Prefer most recent paused (HITL), else most recent open by messageCount. */
export function pickPreferredLiveCase<T extends LiveCaseListItem>(
  cases: T[],
): T | undefined {
  if (!cases.length) return undefined;
  const rank = (c: T) => c.messageCount ?? 0;
  const paused = cases.filter((c) => Boolean(c.takenOverBy));
  if (paused.length) {
    return [...paused].sort((a, b) => rank(b) - rank(a))[0];
  }
  return [...cases].sort((a, b) => rank(b) - rank(a))[0];
}

export function pausedStateLabel(humanLabel: string | null | undefined): string {
  return humanLabel ? `Paused · ${humanLabel}` : "Paused · human";
}
