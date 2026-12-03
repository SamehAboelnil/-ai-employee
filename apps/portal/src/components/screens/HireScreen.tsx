"use client";

import { useEffect, useState, useTransition } from "react";
import {
  connectChannel,
  fetchEmployee,
  fetchKbSources,
  registerKbSource,
  saveEmployee,
  syncKb,
  type Employee,
  type KbSource,
} from "@/lib/api";

type Props = { onSaved: () => void };

export function HireScreen({ onSaved }: Props) {
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [name, setName] = useState("Alex");
  const [jobScope, setJobScope] = useState("");
  const [spaceKey, setSpaceKey] = useState("HANDBOOK");
  const [confluenceSource, setConfluenceSource] = useState<KbSource | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    void fetchEmployee()
      .then((e) => {
        setEmployee(e);
        setName(e.name);
        setJobScope(e.jobScope);
      })
      .catch((err) => setError(String(err)));
    void fetchKbSources()
      .then((r) => {
        const cf = r.sources.find((s) => s.type === "confluence");
        if (cf) setConfluenceSource(cf);
      })
      .catch(() => {
        /* KB list is optional on first paint */
      });
  }, []);

  function saveAndSync() {
    setError(null);
    startTransition(async () => {
      try {
        await saveEmployee({ name, jobScope });
        await connectChannel("portal");
        await connectChannel("sms");
        await connectChannel("email");
        await connectChannel("whatsapp");

        let confluenceId = confluenceSource?.id;
        if (!confluenceId && spaceKey.trim()) {
          const created = await registerKbSource({
            type: "confluence",
            config: {
              spaceKey: spaceKey.trim(),
              title: `Confluence · ${spaceKey.trim()}`,
            },
          });
          confluenceId = created.id;
        }

        const sources = await fetchKbSources();
        const cf =
          sources.sources.find((s) => s.id === confluenceId) ??
          sources.sources.find((s) => s.type === "confluence");
        if (cf) {
          const synced = await syncKb(cf.id);
          setConfluenceSource(synced.source);
        } else {
          const fixtureId = sources.sources[0]?.id;
          if (fixtureId) await syncKb(fixtureId);
        }

        const refreshed = await fetchEmployee();
        setEmployee(refreshed);
        onSaved();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  const confluenceStatus = confluenceSource?.status ?? "not connected";

  return (
    <section>
      <h1 className="screen-title">Hire / Connect</h1>
      <p className="screen-lede">
        Name the employee, set job scope, connect channels and knowledge — then
        Save & sync.
      </p>

      <div className="panel-block" style={{ maxWidth: 560 }}>
        <div
          style={{
            display: "flex",
            gap: "0.85rem",
            alignItems: "center",
            marginBottom: "1.1rem",
          }}
        >
          <div className="avatar" aria-hidden>
            {(name || "A").slice(0, 1).toUpperCase()}
          </div>
          <div>
            <div style={{ fontWeight: 650 }}>Northside Help Desk</div>
            <div className="quiet">Foundation hire — handbook Q&A only</div>
          </div>
        </div>

        <div className="field">
          <label htmlFor="hire-name">Employee name</label>
          <input
            id="hire-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="hire-scope">Job scope</label>
          <textarea
            id="hire-scope"
            value={jobScope}
            onChange={(e) => setJobScope(e.target.value)}
            placeholder="Answer from handbook · refuse if unknown · escalate on request"
          />
        </div>

        <div style={{ margin: "0.5rem 0 1rem" }}>
          <div className="quiet" style={{ marginBottom: "0.35rem" }}>
            Channels
          </div>
          {(
            [
              ["portal", "Portal chat"],
              ["sms", "SMS"],
              ["email", "Email"],
              ["whatsapp", "WhatsApp"],
            ] as const
          ).map(([key, label]) => {
            const status = employee?.channels[key] ?? "—";
            const displayLabel =
              key === "whatsapp"
                ? status === "sandbox"
                  ? "WhatsApp (sandbox)"
                  : status === "connected"
                    ? "WhatsApp"
                    : "WhatsApp (spike)"
                : key === "sms"
                  ? status === "sandbox"
                    ? "SMS (sandbox)"
                    : status === "connected"
                      ? "SMS"
                      : "SMS (stub)"
                  : key === "email"
                    ? status === "mailpit"
                      ? "Email (Mailpit)"
                      : status === "connected"
                        ? "Email"
                        : "Email (stub)"
                    : label;
            return (
              <div className="connect-row" key={key}>
                <span>{displayLabel}</span>
                <span className="status-dot" data-tone="ok">
                  {status}
                </span>
              </div>
            );
          })}
        </div>

        <div style={{ margin: "0.5rem 0 1rem" }}>
          <div className="quiet" style={{ marginBottom: "0.35rem" }}>
            Knowledge
          </div>
          <div className="connect-row">
            <span>Fixture handbook</span>
            <span className="quiet">handbook-v2.pdf</span>
          </div>
          <div className="field" style={{ marginTop: "0.75rem" }}>
            <label htmlFor="hire-confluence-space">
              Confluence space key (primary KB)
            </label>
            <input
              id="hire-confluence-space"
              value={spaceKey}
              onChange={(e) => setSpaceKey(e.target.value)}
              placeholder="HANDBOOK"
              disabled={Boolean(confluenceSource)}
            />
          </div>
          <div className="connect-row">
            <span>Confluence Cloud</span>
            <span
              className="status-dot"
              data-tone={confluenceSource?.status === "healthy" ? "ok" : undefined}
            >
              {confluenceStatus}
            </span>
          </div>
          <p className="quiet" style={{ marginTop: "0.35rem", fontSize: "0.85rem" }}>
            Default <code>CONFLUENCE_MODE=mock</code> syncs fixture pages (no
            live Atlassian). Set live credentials in <code>.env</code> for a
            real space.
          </p>
        </div>

        <div style={{ marginTop: "1.25rem" }}>
          <button
            className="btn-primary"
            disabled={pending || !name.trim() || !jobScope.trim()}
            onClick={saveAndSync}
          >
            {pending ? "Saving…" : "Save & sync →"}
          </button>
        </div>
        {error ? <p className="err">{error}</p> : null}
      </div>
    </section>
  );
}
