"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import {
  createPolicyDraft,
  fetchActivity,
  fetchCase,
  listCases,
  listPolicyDrafts,
  releaseCase,
  sendHumanMessage,
  subscribeActivityStream,
  takeover,
  type ActivityEvent,
  type CaseDetail,
  type HitlReleaseResolution,
} from "@/lib/api";

const RELEASE_RESOLUTIONS: { id: HitlReleaseResolution; label: string }[] = [
  { id: "handed_back", label: "Handed back to AI" },
  { id: "resolved_customer", label: "Resolved with customer" },
  { id: "approved_spend", label: "Approved spend" },
  { id: "declined_spend", label: "Declined spend" },
  { id: "policy_promoted", label: "Policy promoted" },
  { id: "other", label: "Other" },
];

type Props = {
  caseId?: string;
  onCaseChange: (caseId: string) => void;
  onOpenAudit: (caseId: string, highlightType?: string) => void;
  onReviewKbSync?: (draftId: string) => void;
  onOfficeActivity?: () => void;
  role: "office_admin" | "ops";
};

type CaseListItem = {
  id: string;
  customerRef: string;
  channel: string;
  messageCount: number;
  takenOverBy: string | null;
};

/** Detect spend-cap HITL pause from Live activity / takeover actor (generic copy only). */
function resolveSpendCapPause(
  activity: ActivityEvent[],
  takenOverBy?: string | null,
): {
  active: boolean;
  estimatedSpendAud?: number;
  spendCapAud?: number;
} {
  if (!takenOverBy) return { active: false };

  const latestPause = [...activity]
    .reverse()
    .find((e) => e.type === "agent.paused");
  const payload = latestPause?.payload;
  const reason =
    payload && typeof payload.reason === "string" ? payload.reason : undefined;
  const actorFromPayload =
    payload && typeof payload.actor === "string" ? payload.actor : undefined;
  const statusLine = latestPause?.statusLine ?? "";

  const byReason = reason === "spend_cap";
  const byActor =
    takenOverBy === "spend-hitl" ||
    takenOverBy.startsWith("spend-") ||
    actorFromPayload === "spend-hitl";
  const byStatus = /spend-?cap/i.test(statusLine);
  const active = byReason || byActor || byStatus;
  if (!active) return { active: false };

  const estimatedSpendAud =
    payload && typeof payload.estimatedSpendAud === "number"
      ? payload.estimatedSpendAud
      : undefined;
  const spendCapAud =
    payload && typeof payload.spendCapAud === "number"
      ? payload.spendCapAud
      : undefined;

  return { active: true, estimatedSpendAud, spendCapAud };
}

function formatAud(amount: number): string {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function LiveScreen({
  caseId,
  onCaseChange,
  onOpenAudit,
  onReviewKbSync,
  onOfficeActivity,
  role,
}: Props) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [cases, setCases] = useState<CaseListItem[]>([]);
  const [humanBody, setHumanBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savedMessageIds, setSavedMessageIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [lastDraftId, setLastDraftId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [releaseResolution, setReleaseResolution] =
    useState<HitlReleaseResolution>("handed_back");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    void listPolicyDrafts()
      .then((res) => {
        const open = res.drafts.filter(
          (d) => d.status === "draft" || d.status === "approved",
        );
        setSavedMessageIds(new Set(open.map((d) => d.messageId)));
      })
      .catch(() => undefined);
  }, [caseId]);

  const refresh = useCallback(async (id: string) => {
    const [c, a] = await Promise.all([fetchCase(id), fetchActivity(id)]);
    setDetail(c);
    setActivity(a.events);
  }, []);

  const refreshCases = useCallback(async () => {
    const r = await listCases();
    setCases(r.cases);
    return r.cases;
  }, []);

  useEffect(() => {
    void refreshCases()
      .then((listed) => {
        if (!caseId && listed[0]) onCaseChange(listed[0].id);
      })
      .catch((err) => setError(String(err)));
  }, [caseId, onCaseChange, refreshCases]);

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

    const onHitlActivity = (event: ActivityEvent) => {
      if (event.type === "agent.paused" || event.type === "agent.listening") {
        void refresh(caseId).catch(() => undefined);
        void refreshCases().catch(() => undefined);
      }
    };

    void fetchCase(caseId)
      .then((c) => setDetail(c))
      .catch((err) => setError(String(err)));

    stopStream = subscribeActivityStream(caseId, {
      onSnapshot: (events) => {
        setActivity(events);
        if (
          events.some(
            (e) => e.type === "agent.paused" || e.type === "agent.listening",
          )
        ) {
          void refresh(caseId).catch(() => undefined);
        }
      },
      onEvent: (event) => {
        setActivity((prev) => {
          if (event.id && prev.some((e) => e.id === event.id)) return prev;
          return [...prev, event];
        });
        onHitlActivity(event);
      },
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
  }, [caseId, refresh, refreshCases]);

  const paused = Boolean(detail?.case.takenOverBy);
  const spendPause = useMemo(
    () => resolveSpendCapPause(activity, detail?.case.takenOverBy),
    [activity, detail?.case.takenOverBy],
  );
  const softEscalatePause =
    paused &&
    !spendPause.active &&
    (detail?.case.takenOverBy === "escalate-hitl" ||
      /escalat/i.test(
        activity.filter((e) => e.statusLine).at(-1)?.statusLine ?? "",
      ));

  const statusLine =
    activity.filter((e) => e.statusLine).at(-1)?.statusLine ??
    (paused
      ? spendPause.active
        ? "Paused — spend-cap approval"
        : softEscalatePause
          ? "Paused — escalated to human"
          : "Paused — human takeover"
      : "Listening");

  function doTakeover() {
    if (!caseId) return;
    startTransition(async () => {
      try {
        await takeover(caseId, role === "ops" ? "ops" : "office-admin");
        await refresh(caseId);
        await refreshCases();
        onOfficeActivity?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function doRelease() {
    if (!caseId) return;
    startTransition(async () => {
      try {
        await releaseCase(
          caseId,
          role === "ops" ? "ops" : "office-admin",
          releaseResolution,
        );
        await refresh(caseId);
        await refreshCases();
        onOfficeActivity?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function sendHuman() {
    if (!caseId || !humanBody.trim()) return;
    startTransition(async () => {
      try {
        setError(null);
        await sendHumanMessage(
          caseId,
          humanBody.trim(),
          role === "ops" ? "ops" : "office-admin",
        );
        setHumanBody("");
        await refresh(caseId);
        onOfficeActivity?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function saveAsPolicy(messageId: string) {
    if (!caseId) return;
    startTransition(async () => {
      try {
        setError(null);
        setNotice(null);
        const res = await createPolicyDraft({ caseId, messageId });
        setSavedMessageIds((prev) => new Set(prev).add(messageId));
        setLastDraftId(res.draft.id);
        setNotice(
          res.deduped
            ? `Draft already queued: “${res.draft.title}”. Review it on KB Sync.`
            : `Saved as policy draft: “${res.draft.title}”. Review & edit on KB Sync before Approve.`,
        );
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
              {c.takenOverBy ? " · paused" : ""}
            </button>
          ))}
        </div>
      ) : null}

      {!caseId ? (
        <div className="empty-state panel-block">
          <p className="quiet" style={{ margin: 0 }}>
            No open case yet. Switch to <strong>Customer</strong>, send a Chat
            message (office hours or refuse prompt), then return here as Boss to
            take over and coach.
          </p>
          <p className="quiet" style={{ margin: "0.65rem 0 0" }}>
            Boss coaching: Take over → Send as human → <strong>Save as policy</strong>{" "}
            → Approve & sync on KB Sync (explicit approve — no silent learning).
          </p>
        </div>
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
              data-tone={paused ? (spendPause.active ? "danger" : "warn") : "ok"}
            >
              {paused
                ? spendPause.active
                  ? "Agent paused · spend-cap"
                  : "Agent paused"
                : "AI active"}
            </span>
            <span className="quiet">Policy · grounded-only</span>
          </div>

          {paused && spendPause.active ? (
            <div className="spend-hitl-banner" role="status">
              <strong>Spend-cap HITL</strong>
              <span>
                Agent outbound is paused until a human releases this case.
                {spendPause.estimatedSpendAud != null &&
                spendPause.spendCapAud != null
                  ? ` Estimated ${formatAud(spendPause.estimatedSpendAud)} exceeds cap ${formatAud(spendPause.spendCapAud)}.`
                  : null}
              </span>
              <button
                className="btn-primary"
                disabled={pending}
                onClick={doRelease}
              >
                Release to AI
              </button>
            </div>
          ) : null}

          <div className="live-layout">
            <div>
              <div className="panel-block" style={{ marginBottom: "1rem" }}>
                <div className="quiet" style={{ marginBottom: "0.75rem" }}>
                  Transcript
                </div>
                <div className="chat-thread">
                  {detail?.messages.map((m) => {
                    const isHumanOutbound =
                      m.direction === "outbound" && m.actor !== "employee";
                    return (
                      <div
                        key={m.id}
                        className="bubble"
                        data-from={
                          m.direction === "inbound" ? "customer" : "alex"
                        }
                      >
                        <div className="tag">
                          {m.actor} · {m.direction}
                        </div>
                        {m.body}
                        {isHumanOutbound ? (
                          <div style={{ marginTop: "0.65rem" }}>
                            <button
                              className="btn-secondary"
                              disabled={
                                pending || savedMessageIds.has(m.id)
                              }
                              onClick={() => saveAsPolicy(m.id)}
                              title="Create a KB draft from this reply — requires approve on KB Sync"
                            >
                              {savedMessageIds.has(m.id)
                                ? "Saved as draft"
                                : "Save as policy"}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                  {!detail?.messages.length ? (
                    <p className="quiet">Empty case</p>
                  ) : null}
                </div>
              </div>

              <div
                className="panel-block hitl"
                data-paused={paused}
                data-reason={spendPause.active ? "spend_cap" : undefined}
              >
                <div style={{ fontWeight: 650, marginBottom: "0.35rem" }}>
                  {spendPause.active
                    ? "Spend-cap pause"
                    : "Human takeover"}
                </div>
                <p className="quiet" style={{ marginTop: 0 }}>
                  {spendPause.active
                    ? "Pack spend gate opened Foundation HITL. Review the amount, then release to resume the agent."
                    : "Agent will pause outbound tools"}
                </p>
                {!paused ? (
                  <>
                    <button
                      className="btn-primary"
                      disabled={pending}
                      onClick={doTakeover}
                    >
                      Take over this case
                    </button>
                    <p className="quiet coaching-tip">
                      After takeover: reply as Boss, then use{" "}
                      <strong>Save as policy</strong> on that reply to draft KB —
                      Approve & sync on KB Sync makes it citeable.
                    </p>
                  </>
                ) : (
                  <div>
                    <p style={{ marginTop: 0 }}>
                      {spendPause.active ? (
                        <>
                          Paused for spend-cap approval
                          {detail?.case.takenOverBy ? (
                            <>
                              {" "}
                              · actor <strong>{detail.case.takenOverBy}</strong>
                            </>
                          ) : null}
                        </>
                      ) : (
                        <>
                          Taken over by{" "}
                          <strong>{detail?.case.takenOverBy}</strong>
                        </>
                      )}
                    </p>
                    <p className="quiet coaching-tip" style={{ marginTop: 0 }}>
                      Boss coaching loop: Send as human → Save as policy on the
                      reply bubble → review draft on KB Sync → Approve & sync.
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
                      className="btn-secondary"
                      disabled={pending || !humanBody.trim()}
                      onClick={sendHuman}
                    >
                      Send as human
                    </button>
                    <div className="field" style={{ marginTop: "0.75rem" }}>
                      <label htmlFor="release-resolution">Release outcome</label>
                      <select
                        id="release-resolution"
                        value={releaseResolution}
                        onChange={(e) =>
                          setReleaseResolution(
                            e.target.value as HitlReleaseResolution,
                          )
                        }
                      >
                        {RELEASE_RESOLUTIONS.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      className={
                        spendPause.active ? "btn-primary" : "btn-secondary"
                      }
                      style={{ marginLeft: "0.5rem" }}
                      disabled={pending}
                      onClick={doRelease}
                    >
                      {spendPause.active
                        ? "Release spend-cap pause"
                        : "Release to AI"}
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
                data-tone={
                  paused ? (spendPause.active ? "danger" : "warn") : "ok"
                }
                style={{ marginBottom: "0.85rem" }}
              >
                {statusLine}
              </div>
              <div className="quiet" style={{ marginBottom: "0.5rem" }}>
                Outbound tools {paused ? "paused" : "allowed"} · grounded-only
                {spendPause.active ? " · spend-cap HITL" : ""}
              </div>
              <ul className="activity-list">
                {activity.map((e, i) => (
                  <li
                    key={`${e.type}-${i}`}
                    data-active={highlight === e.type}
                    data-spend={
                      e.payload?.reason === "spend_cap" ||
                      e.payload?.reason === "spend_cap_resolved"
                        ? "true"
                        : undefined
                    }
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
                    {e.payload &&
                    e.type === "agent.paused" &&
                    typeof e.payload.estimatedSpendAud === "number" &&
                    typeof e.payload.spendCapAud === "number"
                      ? ` · ${formatAud(e.payload.estimatedSpendAud)} / cap ${formatAud(e.payload.spendCapAud)}`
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
      {notice ? (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.65rem",
            alignItems: "center",
            marginTop: "0.75rem",
          }}
        >
          <p className="quiet" style={{ margin: 0 }}>
            {notice}
          </p>
          {lastDraftId && onReviewKbSync ? (
            <button
              className="btn-primary"
              type="button"
              onClick={() => onReviewKbSync(lastDraftId)}
            >
              Review on KB Sync
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? <p className="err">{error}</p> : null}
    </section>
  );
}
