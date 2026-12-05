/**
 * Live / presence clarity helpers — which case, which human, which customer.
 * Pure functions (unit-tested) shared by presence API + case list shaping.
 */

export type CasePickInput = {
  id: string;
  channel: string;
  customerRef: string;
  takenOverBy?: string | null;
  messageCount?: number;
};

/** Short human label for HITL actor — Boss / Office Admin (product synonyms). */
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

/** Named demo / Chat persona from customerRef when known. */
export function customerPersonaLabel(
  customerRef: string | null | undefined,
): string | null {
  if (!customerRef) return null;
  const raw = customerRef.trim();
  if (!raw) return null;
  const key = raw.toLowerCase();
  if (PERSONA_BY_REF[key]) return PERSONA_BY_REF[key]!;
  // Email / phone webhook refs — use local-part or last-4 when short.
  if (raw.includes("@")) {
    const local = raw.split("@")[0] ?? raw;
    const known = PERSONA_BY_REF[local.toLowerCase()];
    if (known) return known;
    return local.charAt(0).toUpperCase() + local.slice(1);
  }
  if (/^\+?\d+$/.test(raw.replace(/[\s-]/g, ""))) {
    return "Priya";
  }
  // Plain name-ish refs
  if (/^[a-z][a-z0-9_-]{1,32}$/i.test(raw) && !raw.includes("-demo")) {
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  }
  return null;
}

export function caseTitle(input: {
  customerRef: string;
  channel: string;
  persona?: string | null;
}): string {
  const who = input.persona ?? customerPersonaLabel(input.customerRef) ?? input.customerRef;
  return `${who} · ${input.channel}`;
}

/**
 * Prefer most recent paused (HITL) case, else most recent open by activity.
 * `messageCount` is the recency proxy when no timestamps are on the list row.
 */
export function pickPreferredLiveCase<T extends CasePickInput>(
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

export function sortCasesForLive<T extends CasePickInput>(cases: T[]): T[] {
  return [...cases].sort((a, b) => {
    const aPaused = Boolean(a.takenOverBy) ? 1 : 0;
    const bPaused = Boolean(b.takenOverBy) ? 1 : 0;
    if (aPaused !== bPaused) return bPaused - aPaused;
    return (b.messageCount ?? 0) - (a.messageCount ?? 0);
  });
}

export function activeCaseView(input: {
  id: string;
  channel: string;
  customerRef: string;
  takenOverBy?: string | null;
}): {
  id: string;
  channel: string;
  customerRef: string;
  persona: string | null;
  title: string;
  takenOverBy: string | null;
  takenOverByLabel: string | null;
} {
  const persona = customerPersonaLabel(input.customerRef);
  const takenOverBy = input.takenOverBy ?? null;
  return {
    id: input.id,
    channel: input.channel,
    customerRef: input.customerRef,
    persona,
    title: caseTitle({
      customerRef: input.customerRef,
      channel: input.channel,
      persona,
    }),
    takenOverBy,
    takenOverByLabel: hitlHumanLabel(takenOverBy),
  };
}
