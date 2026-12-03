"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  fetchActivity,
  fetchCase,
  listCases,
  releaseCase,
  sendHumanMessage,
  subscribeActivityStream,
  takeover,
  type ActivityEvent,
  type CaseDetail,
} from "@/lib/api";

type Props = {
  caseId?: string;
  onCaseChange: (caseId: string) => void;
  onOpenAudit: (caseId: string, highlightType?: string) => void;
  role: "office_admin" | "ops";
};

export function LiveScreen({
  caseId,
  onCaseChange,
  onOpenAudit,
  role,
}: Props) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [cases, setCases] = useState<
    { id: string; customerRef: string; channel: string; messageCount: number }[]
  >([]);
  const [humanBody, setHumanBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const refresh = useCallback(async (id: string) => {
    const [c, a] = await Promise.all([fetchCase(id), fetchActivity(id)]);
    setDetail(c);
    setActivity(a.events);
  }, []);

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
    let poll: ReturnType<typeof setInterval> | undefined;
    let stopStream: (() => void) | undefined;
    let usePoll = false;

    const startPoll = () => {
      if (poll) return;
      usePoll = true;
      void refresh(caseId).catch((err) => setError(String(err)));
      poll = setInterval(() => {
        void refresh(caseId).catch(() => undefined);
      }, 2500);
    };

    void fetchCase(caseId)
      .then((c) => setDetail(c))
      .catch((err) => setError(String(err)));

    stopStream = subscribeActivityStream(caseId, {
      onSnapshot: (events) => setActivity(events),
      onEvent: (event) =>
        setActivity((prev) => {
          if (event.id && prev.some((e) => e.id === event.id)) return prev;
          return [...prev, event];
        }),
      onError: () => {
        if (!usePoll) startPoll();
      },
    });

    // Safety net if SSE never delivers a snapshot.
    const fallback = setTimeout(() => {
      if (!usePoll) {
        void fetchActivity(caseId)
          .then((a) => {
            if (a.events.length) setActivity(a.events);
          })
          .catch(() => startPoll());
      }
    }, 4000);

    return () => {
      clearTimeout(fallback);
      stopStream?.();
      if (poll) clearInterval(poll);
    };
  }, [caseId, refresh]);

  const paused = Boolean(detail?.case.takenOverBy);
  const statusLine =
    activity.filter((e) => e.statusLine).at(-1)?.statusLine ??
    (paused ? "Paused — human takeover" : "Listening");

  function doTakeover() {
    if (!caseId) return;
    startTransition(async () => {
      try {
        await takeover(caseId, role === "ops" ? "ops" : "office-admin");
        await refresh(caseId);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function doRelease() {
    if (!caseId) return;
    startTransition(async () => {
      try {
        await releaseCase(caseId, role === "ops" ? "ops" : "office-admin");
        await refresh(caseId);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function sendHuman() {
    if (!caseId || !humanBody.trim()) return;
    startTransition(async () => {
      try {
        await sendHumanMessage(
          caseId,
          humanBody.trim(),
          role === "ops" ? "ops" : "office-admin",
        );
        setHumanBody("");
        await refresh(caseId);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  return (
    <section>
      <h1 className="screen-title">Live</h1>
      <p className="screen-lede">
        Watch the open case. Transcript centre; agent activity on the right.
      </p>

      {cases.length > 1 ? (
        <div style={{ marginBottom: "1rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          {cases.map((c) => (
            <button
              key={c.id}
              className="btn-secondary"
              data-active={c.id === caseId}
              onClick={() => onCaseChange(c.id)}
              style={
                c.id === caseId
                  ? { borderColor: "var(--accent)", color: "var(--accent-deep)" }
                  : undefined
              }
            >
              {c.customerRef} · {c.channel}
            </button>
          ))}
        </div>
      ) : null}

      {!caseId ? (
        <p className="quiet">
          No open case yet — send a Chat message as Customer first.
        </p>
      ) : (
        <>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.75rem 1.25rem",
              marginBottom: "1rem",
              alignItems: "center",
            }}
          >
            <code>{caseId.slice(0, 8)}…</code>
            <span className="quiet">{detail?.case.channel}</span>
            <span className="quiet">{detail?.case.customerRef}</span>
            <span
              className="status-dot"
              data-tone={paused ? "warn" : "ok"}
            >
              {paused ? "Agent paused" : "AI active"}
            </span>
            <span className="quiet">Policy · grounded-only</span>
          </div>

          <div className="live-layout">
            <div>
              <div className="panel-block" style={{ marginBottom: "1rem" }}>
                <div className="quiet" style={{ marginBottom: "0.75rem" }}>
                  Transcript
                </div>
                <div className="chat-thread">
                  {detail?.messages.map((m) => (
                    <div
                      key={m.id}
                      className="bubble"
                      data-from={m.direction === "inbound" ? "customer" : "alex"}
                    >
                      <div className="tag">
                        {m.actor} · {m.direction}
                      </div>
                      {m.body}
                    </div>
                  ))}
                  {!detail?.messages.length ? (
                    <p className="quiet">Empty case</p>
                  ) : null}
                </div>
              </div>

              <div className="panel-block hitl" data-paused={paused}>
                <div style={{ fontWeight: 650, marginBottom: "0.35rem" }}>
                  Human takeover
                </div>
                <p className="quiet" style={{ marginTop: 0 }}>
                  Agent will pause outbound tools
                </p>
                {!paused ? (
                  <button
                    className="btn-primary"
                    disabled={pending}
                    onClick={doTakeover}
                  >
                    Take over this case
                  </button>
                ) : (
                  <div>
                    <p style={{ marginTop: 0 }}>
                      Taken over by <strong>{detail?.case.takenOverBy}</strong>
                    </p>
                    <div className="field">
                      <label htmlFor="human-msg">Reply as human</label>
                      <textarea
                        id="human-msg"
                        value={humanBody}
                        onChange={(e) => setHumanBody(e.target.value)}
                        placeholder="Send as human…"
                      />
                    </div>
                    <button
                      className="btn-primary"
                      disabled={pending || !humanBody.trim()}
                      onClick={sendHuman}
                    >
                      Send as human
                    </button>
                    <button
                      className="btn-secondary"
                      style={{ marginLeft: "0.5rem" }}
                      disabled={pending}
                      onClick={doRelease}
                    >
                      Release to AI
                    </button>
                  </div>
                )}
              </div>
            </div>

            <aside className="panel-block">
              <div style={{ fontWeight: 650, marginBottom: "0.25rem" }}>
                Agent activity
              </div>
              <div
                className="status-dot"
                data-tone={paused ? "warn" : "ok"}
                style={{ marginBottom: "0.85rem" }}
              >
                {statusLine}
              </div>
              <div className="quiet" style={{ marginBottom: "0.5rem" }}>
                Outbound tools {paused ? "paused" : "allowed"} · grounded-only
              </div>
              <ul className="activity-list">
                {activity.map((e, i) => (
                  <li
                    key={`${e.type}-${i}`}
                    data-active={highlight === e.type}
                    onClick={() => {
                      setHighlight(e.type);
                      onOpenAudit(caseId, e.type);
                    }}
                    style={{ cursor: "pointer" }}
                    title="Open matching audit trail"
                  >
                    {e.statusLine ?? e.type}
                    {e.payload && "hits" in e.payload
                      ? ` · hits=${String(e.payload.hits)}`
                      : ""}
                  </li>
                ))}
                {!activity.length ? (
                  <li className="quiet">No activity yet</li>
                ) : null}
              </ul>
            </aside>
          </div>
        </>
      )}
      {error ? <p className="err">{error}</p> : null}
    </section>
  );
}
