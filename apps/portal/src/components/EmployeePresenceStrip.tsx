"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchEmployeePresence,
  type EmployeePresence,
  type PresenceState,
  type PresenceWindowRow,
} from "@/lib/api";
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
  const rows = windowOverride?.length ? windowOverride : base.window;
  const name = base.employee.name || employeeName;
  const initial = base.employee.avatarInitial || employeeInitial;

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
        size={variant === "live" ? "panel" : "strip"}
      />
      <LiveActivityWindow
        rows={rows}
        emptyLabel={
          variant === "live"
            ? "No activity yet — send a Chat message as Customer first."
            : "Waiting for the first message."
        }
        onRowClick={onRowClick}
        highlightType={highlightType}
      />
    </aside>
  );
}
