"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchEmployeePresence,
  type EmployeePresence,
  type PresenceActiveCase,
  type PresenceState,
  type PresenceWindowRow,
} from "@/lib/api";
import { hitlHumanLabel } from "@/lib/live-case";
import { LiveActivityWindow } from "@/components/LiveActivityWindow";
import { PresenceFigure } from "@/components/PresenceFigure";

const POLL_MS = 2500;

type Props = {
  caseId?: string;
  /** Chat turn in flight — optimistic Working before poll catches up. */
  chatInFlight?: boolean;
  /** Live SSE rows override polled window when present. */
  windowOverride?: PresenceWindowRow[];
  presenceOverride?: PresenceState;
  statusLineOverride?: string;
  humanLabelOverride?: string | null;
  activeCaseOverride?: PresenceActiveCase | null;
  employeeName?: string;
  employeeInitial?: string;
  variant?: "chat" | "live";
  onRowClick?: (type: string) => void;
  highlightType?: string | null;
};

function applyInFlight(
  data: EmployeePresence | null,
  chatInFlight: boolean,
  name: string,
  initial: string,
): EmployeePresence {
  if (!data) {
    return {
      employee: {
        id: "",
        name,
        avatarInitial: initial,
        status: "on_duty",
      },
      presence: chatInFlight ? "working" : "idle",
      statusLine: chatInFlight
        ? "Checking the handbook…"
        : "On duty · waiting for your message",
      activeCaseId: null,
      activeCase: null,
      window: [],
      source: "mock_idle",
      evaluatedAt: new Date().toISOString(),
    };
  }
  if (!chatInFlight || data.presence === "paused") return data;
  return {
    ...data,
    presence: "working",
    statusLine:
      data.presence === "working"
        ? data.statusLine
        : "Checking the handbook…",
  };
}

function formatActiveCaseLine(active: PresenceActiveCase | null | undefined) {
  if (!active) return null;
  const shortId = `${active.id.slice(0, 8)}…`;
  return `${shortId} · ${active.title}`;
}

/**
 * Presence figure + live window for Chat / Live.
 * Polls thin presence API; optional overrides from Live SSE / Chat pending.
 */
export function EmployeePresenceStrip({
  caseId,
  chatInFlight = false,
  windowOverride,
  presenceOverride,
  statusLineOverride,
  humanLabelOverride,
  activeCaseOverride,
  employeeName = "Alex",
  employeeInitial = "A",
  variant = "chat",
  onRowClick,
  highlightType,
}: Props) {
  const [data, setData] = useState<EmployeePresence | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchEmployeePresence(
        caseId ? { caseId } : undefined,
      );
      setData(next);
    } catch {
      // Soft — strip still shows idle/in-flight local fallback.
    }
  }, [caseId]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      void refresh();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    if (chatInFlight) void refresh();
  }, [chatInFlight, refresh]);

  const base = applyInFlight(
    data,
    chatInFlight,
    employeeName,
    employeeInitial,
  );
  const presence = presenceOverride ?? base.presence;
  const statusLine = statusLineOverride ?? base.statusLine;
  // Prefer live SSE rows; else polled window — never blank when API has activity.
  const rows =
    windowOverride && windowOverride.length > 0
      ? windowOverride
      : base.window;
  const name = base.employee.name || employeeName;
  const initial = base.employee.avatarInitial || employeeInitial;
  const activeCase = activeCaseOverride ?? base.activeCase ?? null;
  const humanLabel =
    humanLabelOverride ??
    activeCase?.takenOverByLabel ??
    hitlHumanLabel(activeCase?.takenOverBy) ??
    null;
  const caseLine = formatActiveCaseLine(activeCase);
  const emptyLabel =
    variant === "live"
      ? caseId || activeCase
        ? "No activity on this case yet."
        : "No open case yet — run demo-customers or send a Chat message."
      : "Waiting for the first message.";

  return (
    <aside
      className="presence-strip"
      data-variant={variant}
      data-state={presence}
    >
      <PresenceFigure
        name={name}
        initial={initial}
        state={presence}
        statusLine={statusLine}
        humanLabel={presence === "paused" ? humanLabel : null}
        size={variant === "live" ? "panel" : "strip"}
      />
      {caseLine ? (
        <div className="presence-active-case" title={activeCase?.id}>
          <span className="presence-active-case-label">Active case</span>
          <span className="presence-active-case-value">{caseLine}</span>
          {activeCase?.persona ? (
            <span className="presence-active-case-persona">
              Customer · {activeCase.persona}
            </span>
          ) : null}
          {presence === "paused" && humanLabel ? (
            <span className="presence-active-case-hitl">
              HITL · {humanLabel}
            </span>
          ) : null}
        </div>
      ) : null}
      <LiveActivityWindow
        rows={rows}
        emptyLabel={emptyLabel}
        onRowClick={onRowClick}
        highlightType={highlightType}
      />
    </aside>
  );
}
