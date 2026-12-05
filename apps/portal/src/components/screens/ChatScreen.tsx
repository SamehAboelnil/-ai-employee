"use client";

import { useState, useTransition } from "react";
import { EmployeePresenceStrip } from "@/components/EmployeePresenceStrip";
import {
  formatAedt,
  postChat,
  requestEscalate,
  type Citation,
  type ChatResult,
} from "@/lib/api";

/** Quiet stale hint when sync age exceeds office KB lag window (24h default). */
const KB_STALE_MS = 24 * 60 * 60 * 1000;

function citationStale(syncedAt?: string): boolean {
  if (!syncedAt) return false;
  const ms = Date.parse(syncedAt);
  if (Number.isNaN(ms)) return false;
  return Date.now() - ms > KB_STALE_MS;
}

type ThreadItem =
  | { kind: "customer"; body: string }
  | {
      kind: "alex";
      body: string;
      outcome: string;
      citations: Citation[];
      /** Show escalate CTA only on the latest refused turn until used. */
      escalateAvailable?: boolean;
    };

const DEMO_PROMPTS = [
  {
    id: "grounded",
    label: "Office hours (grounded)",
    text: "What are your office hours?",
  },
  {
    id: "refuse",
    label: "Outside handbook (refuse)",
    text: "What is the CEO sandwich preference xyzzy?",
  },
] as const;

type Props = {
  employeeName: string;
  onCaseOpened: (caseId: string) => void;
  onTurnComplete?: () => void;
};

export function ChatScreen({
  employeeName,
  onCaseOpened,
  onTurnComplete,
}: Props) {
  const [message, setMessage] = useState("What are your office hours?");
  const [caseId, setCaseId] = useState<string | undefined>();
  const [thread, setThread] = useState<ThreadItem[]>([]);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<Citation | null>(null);
  const [pending, startTransition] = useTransition();

  function appendAlex(data: ChatResult) {
    setCaseId(data.caseId);
    onCaseOpened(data.caseId);
    setThread((t) => [
      ...t.map((item) =>
        item.kind === "alex" ? { ...item, escalateAvailable: false } : item,
      ),
      {
        kind: "alex" as const,
        body: data.reply,
        outcome: data.outcome,
        citations: data.citations ?? [],
        escalateAvailable: data.outcome === "refused",
      },
    ]);
    onTurnComplete?.();
  }

  function send() {
    if (!message.trim()) return;
    const outbound = message.trim();
    setError(null);
    setChecking(true);
    setThread((t) => [...t, { kind: "customer", body: outbound }]);
    setMessage("");

    startTransition(async () => {
      try {
        const data: ChatResult = await postChat({
          message: outbound,
          caseId,
          customerRef: "maya",
        });
        appendAlex(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setChecking(false);
      }
    });
  }

  function escalateToHuman() {
    if (!caseId) return;
    setError(null);
    setChecking(true);
    const outbound = "Please escalate to a human.";
    setThread((t) => [
      ...t.map((item) =>
        item.kind === "alex" ? { ...item, escalateAvailable: false } : item,
      ),
      { kind: "customer", body: outbound },
    ]);

    startTransition(async () => {
      try {
        const data = await requestEscalate(caseId, outbound);
        appendAlex(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setChecking(false);
      }
    });
  }

  const inFlight = checking || pending;

  return (
    <section className="chat-layout chat-with-presence">
      <EmployeePresenceStrip
        caseId={caseId}
        chatInFlight={inFlight}
        employeeName={employeeName}
        employeeInitial={employeeName.slice(0, 1).toUpperCase()}
        variant="chat"
      />

      <div>
      <div className="screen-head">
        <div className="chat-header-row">
          <h1 className="screen-title" style={{ marginBottom: 0 }}>
            Chat with {employeeName} · portal
          </h1>
          <span className="status-dot" data-tone="ok">
            AI disclosed
          </span>
        </div>
        <p className="screen-lede">
          Talk to {employeeName}. Presence + live window show what they are
          doing; citations stay visible; tool names stay on Live.
        </p>
      </div>

      <div className="chat-thread">
        {thread.length === 0 && !checking ? (
          <div className="empty-state">
            <p className="quiet" style={{ margin: 0 }}>
              Empty thread — try a demo prompt. Grounded answers cite the
              handbook; unknown topics refuse (or escalate per Hire policy).
            </p>
            <div className="empty-state-actions">
              {DEMO_PROMPTS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn-secondary"
                  onClick={() => setMessage(p.text)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {thread.map((item, i) =>
          item.kind === "customer" ? (
            <div className="bubble" data-from="customer" key={`c-${i}`}>
              <div className="tag">Maya</div>
              {item.body}
            </div>
          ) : (
            <div className="bubble" data-from="alex" key={`a-${i}`}>
              <div className="tag">
                {employeeName} · {item.outcome}
              </div>
              <div>{item.body}</div>
              {item.escalateAvailable ? (
                <div style={{ margin: "0.65rem 0 0" }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={pending || checking}
                    onClick={escalateToHuman}
                  >
                    Escalate to a human
                  </button>
                </div>
              ) : null}
              {item.citations.length ? (
                <div className="sources">
                  Sources ·{" "}
                  {item.citations.map((c) => (
                    <button
                      key={c.chunkId}
                      className="btn-secondary"
                      style={{
                        padding: "0.2rem 0.5rem",
                        marginRight: "0.35rem",
                        fontSize: "0.82rem",
                      }}
                      onClick={() => setDrawer(c)}
                    >
                      {c.title}
                      {c.anchor ? ` · §${c.anchor}` : ""}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ),
        )}
        {inFlight ? (
          <p className="quiet chat-checking">
            {employeeName} is checking the handbook…
          </p>
        ) : null}
      </div>

      <div className="field chat-composer">
        <label htmlFor="chat-msg">Message {employeeName}</label>
        <textarea
          id="chat-msg"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={`Message ${employeeName}…`}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div>
          <button
            className="btn-primary"
            disabled={pending || !message.trim()}
            onClick={send}
          >
            Send
          </button>
        </div>
      </div>

      {drawer ? (
        <div className="panel-block">
          <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem" }}>
            <strong>
              {drawer.title}
              {drawer.anchor ? ` · §${drawer.anchor}` : ""}
            </strong>
            <button className="btn-secondary" onClick={() => setDrawer(null)}>
              Close
            </button>
          </div>
          <p style={{ margin: "0.6rem 0 0", lineHeight: 1.45 }}>{drawer.excerpt}</p>
          {drawer.syncedAt ? (
            <p className="quiet" style={{ margin: "0.55rem 0 0", fontSize: "0.85rem" }}>
              Last sync {formatAedt(drawer.syncedAt)} (Australia/Sydney)
              {citationStale(drawer.syncedAt) ? " · may be stale" : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="err">{error}</p> : null}
      </div>
    </section>
  );
}
