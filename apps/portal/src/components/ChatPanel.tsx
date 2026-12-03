"use client";

import { useState, useTransition } from "react";

type Citation = {
  chunkId: string;
  title: string;
  excerpt: string;
  score: number;
};

type Activity = { type: string; statusLine?: string };

type ChatResult = {
  caseId: string;
  turnId: string;
  outcome: string;
  reply: string;
  citations: Citation[];
  activity: Activity[];
};

type Props = {
  officeId: string;
  apiBase: string;
};

export function ChatPanel({ officeId, apiBase }: Props) {
  const [message, setMessage] = useState("What are your office hours?");
  const [caseId, setCaseId] = useState<string | undefined>();
  const [result, setResult] = useState<ChatResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function send() {
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch(`${apiBase}/v1/offices/${officeId}/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ message, caseId }),
        });
        if (!res.ok) {
          throw new Error(await res.text());
        }
        const data = (await res.json()) as ChatResult;
        setResult(data);
        setCaseId(data.caseId);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  async function takeover() {
    if (!caseId) return;
    await fetch(`${apiBase}/v1/offices/${officeId}/cases/${caseId}/takeover`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ actor: "office-admin" }),
    });
    setMessage("hello again after takeover");
  }

  return (
    <section className="panel">
      <style jsx>{`
        .panel {
          display: grid;
          gap: 1.25rem;
          max-width: 720px;
          margin: 0 auto;
          padding: 0 1.25rem 3rem;
        }
        .shell-note {
          color: var(--muted);
          font-size: 0.9rem;
        }
        .composer {
          display: grid;
          gap: 0.75rem;
        }
        textarea {
          width: 100%;
          min-height: 88px;
          resize: vertical;
          padding: 0.9rem 1rem;
          border-radius: 10px;
          border: 1px solid var(--border);
          background: var(--bg-elevated);
          color: var(--ink);
        }
        .actions {
          display: flex;
          gap: 0.75rem;
          flex-wrap: wrap;
        }
        .primary,
        .secondary {
          border-radius: 8px;
          padding: 0.65rem 1.1rem;
          border: 1px solid transparent;
        }
        .primary {
          background: var(--accent);
          color: #04140f;
          font-weight: 600;
        }
        .primary:disabled {
          opacity: 0.6;
        }
        .secondary {
          background: transparent;
          border-color: var(--border);
          color: var(--ink);
        }
        .reply {
          padding: 1rem 1.1rem;
          border-left: 3px solid var(--accent);
          background: var(--accent-soft);
        }
        .outcome {
          text-transform: uppercase;
          letter-spacing: 0.06em;
          font-size: 0.75rem;
          color: var(--muted);
          margin-bottom: 0.4rem;
        }
        .cite {
          margin-top: 0.75rem;
          font-size: 0.85rem;
          color: var(--muted);
        }
        .activity {
          list-style: none;
          padding: 0;
          margin: 0;
          display: grid;
          gap: 0.35rem;
        }
        .activity li {
          font-size: 0.85rem;
          color: var(--muted);
        }
        .err {
          color: var(--danger);
        }
      `}</style>

      <p className="shell-note">
        Role: Customer · Employee: Alex · Office{" "}
        <code>{officeId.slice(0, 8)}…</code>
      </p>

      <div className="composer">
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Ask Alex something from the handbook…"
        />
        <div className="actions">
          <button className="primary" disabled={pending || !message.trim()} onClick={send}>
            {pending ? "Alex is checking…" : "Send"}
          </button>
          <button className="secondary" disabled={!caseId} onClick={() => void takeover()}>
            Take over (admin)
          </button>
        </div>
      </div>

      {error ? <p className="err">{error}</p> : null}

      {result ? (
        <div className="reply">
          <div className="outcome">{result.outcome}</div>
          <div>{result.reply}</div>
          {result.citations?.length ? (
            <div className="cite">
              Citations:{" "}
              {result.citations.map((c) => `${c.title} (${c.chunkId})`).join(", ")}
            </div>
          ) : null}
          {result.activity?.length ? (
            <ul className="activity" style={{ marginTop: "1rem" }}>
              {result.activity.map((a, i) => (
                <li key={`${a.type}-${i}`}>
                  {a.statusLine ?? a.type}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
