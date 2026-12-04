"use client";

import { useEffect, useState } from "react";
import {
  fetchAudit,
  formatAedt,
  listCases,
  type AuditEvent,
  type CaseHitlTiming,
} from "@/lib/api";

type Props = {
  caseId?: string;
  highlightType?: string;
  onCaseChange: (caseId: string) => void;
};

const LABEL: Record<string, string> = {
  "case.opened": "case.opened",
  "message.inbound": "msg.in",
  "message.outbound": "msg.out",
  "message.outbound.human": "msg.out.human",
  "retrieve.executed": "kb.retrieve",
  "inbound.prepared": "inbound.prepared",
  "answer.grounded": "kb.cite / grounded",
  "answer.refused": "agent.refuse",
  "answer.escalated": "agent.escalate",
  "hitl.takeover": "hitl.takeover",
  "hitl.release": "hitl.release",
  "disclosure.shown": "disclosure.shown",
  "tool.requested": "tool.requested",
  "tool.completed": "tool.completed",
  "kb.sync.started": "kb.sync.started",
  "kb.sync.completed": "kb.sync.completed",
  "kb.draft.created": "kb.draft.created",
  "kb.draft.approved": "kb.draft.approved",
  "kb.draft.synced": "kb.draft.synced",
  "kb.draft.rejected": "kb.draft.rejected",
};

function formatMs(ms: number | null | undefined): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

export function AuditScreen({ caseId, highlightType, onCaseChange }: Props) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [hitlTiming, setHitlTiming] = useState<CaseHitlTiming | null>(null);
  const [filter, setFilter] = useState<
    "all" | "escalated" | "refused" | "hitl" | "prepared"
  >("all");
  const [cases, setCases] = useState<{ id: string; customerRef: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listCases()
      .then((r) => {
        setCases(r.cases);
        if (!caseId && r.cases[0]) onCaseChange(r.cases[0].id);
      })
      .catch((err) => setError(String(err)));
  }, [caseId, onCaseChange]);

  useEffect(() => {
    if (!caseId) return;
    void fetchAudit(caseId)
      .then((r) => {
        setEvents(r.events);
        setHitlTiming(r.hitlTiming ?? null);
      })
      .catch((err) => setError(String(err)));
  }, [caseId]);

  function exportJson() {
    const blob = new Blob([JSON.stringify(events, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `audit-${caseId ?? "case"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const visible = events.filter((e) => {
    if (filter === "all") return true;
    if (filter === "escalated") {
      return (
        e.type === "answer.escalated" ||
        (e.type === "answer.refused" && e.payload?.escalated === true) ||
        (e.type === "message.outbound" && e.payload?.outcome === "escalated") ||
        e.payload?.tool === "escalate_human"
      );
    }
    if (filter === "refused") {
      return (
        e.type === "answer.refused" && e.payload?.escalated !== true
      );
    }
    if (filter === "prepared") {
      return e.type === "inbound.prepared";
    }
    return e.type === "hitl.takeover" || e.type === "hitl.release";
  });

  return (
    <section>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.75rem",
          justifyContent: "space-between",
          alignItems: "baseline",
        }}
      >
        <div>
          <h1 className="screen-title">Audit</h1>
          <p className="screen-lede">
            Append-only event trail. Read-only evidence — not a dashboard.
          </p>
        </div>
        <button
          className="btn-secondary"
          disabled={!events.length}
          onClick={exportJson}
        >
          Export JSON
        </button>
      </div>

      {cases.length ? (
        <div style={{ marginBottom: "1rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          {cases.map((c) => (
            <button
              key={c.id}
              className="btn-secondary"
              onClick={() => onCaseChange(c.id)}
              style={
                c.id === caseId
                  ? { borderColor: "var(--accent)", color: "var(--accent-deep)" }
                  : undefined
              }
            >
              {c.customerRef}
            </button>
          ))}
        </div>
      ) : null}

      {caseId && hitlTiming ? (
        <div className="panel-block" style={{ marginBottom: "1rem", maxWidth: 720 }}>
          <strong>HITL timing</strong>
          <p className="quiet" style={{ margin: "0.35rem 0 0" }}>
            Time-to-HITL {formatMs(hitlTiming.timeToHitlMs)}
            {" · "}
            Time-in-HITL {formatMs(hitlTiming.timeInHitlMs)}
            {hitlTiming.takeoverReason
              ? ` · reason ${hitlTiming.takeoverReason}`
              : ""}
          </p>
        </div>
      ) : null}

      {caseId ? (
        <div
          style={{
            marginBottom: "0.75rem",
            display: "flex",
            gap: "0.35rem",
            flexWrap: "wrap",
          }}
          role="group"
          aria-label="Audit event filter"
        >
          {(
            [
              ["all", "All"],
              ["refused", "Refused"],
              ["escalated", "Escalated"],
              ["hitl", "HITL"],
              ["prepared", "Inbound prep"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="btn-secondary"
              data-active={filter === id}
              onClick={() => setFilter(id)}
              style={
                filter === id
                  ? { borderColor: "var(--accent)", color: "var(--accent-deep)" }
                  : undefined
              }
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {!caseId ? (
        <p className="quiet">Open a case from Chat or Live first.</p>
      ) : (
        <div className="panel-block" style={{ overflowX: "auto" }}>
          <table className="audit-table">
            <thead>
              <tr>
                <th>Time (AEDT)</th>
                <th>Event</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((e, i) => {
                const active =
                  highlightType &&
                  (e.type === highlightType ||
                    LABEL[e.type]?.includes(
                      highlightType.replace("agent.", "").replace("tool.kb.", "kb."),
                    ));
                return (
                  <tr
                    key={`${e.type}-${i}`}
                    style={
                      active
                        ? { background: "var(--accent-soft)" }
                        : undefined
                    }
                  >
                    <td style={{ whiteSpace: "nowrap" }}>
                      {formatAedt(e.createdAt)}
                    </td>
                    <td>
                      <code>{LABEL[e.type] ?? e.type}</code>
                    </td>
                    <td className="quiet">
                      {e.actor}
                      {e.payload && Object.keys(e.payload).length
                        ? ` · ${JSON.stringify(e.payload)}`
                        : ""}
                    </td>
                  </tr>
                );
              })}
              {!visible.length ? (
                <tr>
                  <td colSpan={3} className="quiet">
                    No audit events yet
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
      {error ? <p className="err">{error}</p> : null}
    </section>
  );
}
