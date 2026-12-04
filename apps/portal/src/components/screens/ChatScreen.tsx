"use client";

import { useState, useTransition } from "react";
import { postChat, type Citation, type ChatResult } from "@/lib/api";

type ThreadItem =
  | { kind: "customer"; body: string }
  | {
      kind: "alex";
      body: string;
      outcome: string;
      citations: Citation[];
    };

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
        setCaseId(data.caseId);
        onCaseOpened(data.caseId);
        setThread((t) => [
          ...t,
          {
            kind: "alex",
            body: data.reply,
            outcome: data.outcome,
            citations: data.citations ?? [],
          },
        ]);
        onTurnComplete?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setChecking(false);
      }
    });
  }

  return (
    <section>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem 1rem",
          alignItems: "baseline",
          marginBottom: "0.35rem",
        }}
      >
        <h1 className="screen-title" style={{ marginBottom: 0 }}>
          Chat with {employeeName} · portal
        </h1>
        <span className="status-dot" data-tone="ok">
          AI disclosed
        </span>
      </div>
      <p className="screen-lede">
        Talk to {employeeName}. Citations stay visible; tool names stay on Live.
      </p>

      <div className="chat-thread">
        {thread.length === 0 && !checking ? (
          <p className="quiet">Say hello — grounded answers cite the handbook.</p>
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
              {item.outcome === "refused" ? (
                <p style={{ margin: "0.65rem 0 0" }}>
                  Want me to escalate to a human?
                </p>
              ) : null}
              {item.citations.length ? (
                <div className="sources">
                  Sources ·{" "}
                  {item.citations.map((c, idx) => (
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
                      {idx < item.citations.length - 1 ? "" : ""}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ),
        )}
        {checking || pending ? (
          <p className="quiet">{employeeName} is checking the handbook…</p>
        ) : null}
      </div>

      <div className="field" style={{ maxWidth: 560 }}>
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
        <div className="panel-block" style={{ marginTop: "1rem", maxWidth: 560 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <strong>
              {drawer.title}
              {drawer.anchor ? ` · §${drawer.anchor}` : ""}
            </strong>
            <button className="btn-secondary" onClick={() => setDrawer(null)}>
              Close
            </button>
          </div>
          <p style={{ margin: "0.6rem 0 0", lineHeight: 1.45 }}>{drawer.excerpt}</p>
        </div>
      ) : null}

      {error ? <p className="err">{error}</p> : null}
    </section>
  );
}
