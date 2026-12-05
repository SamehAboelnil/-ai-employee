"use client";

import { useEffect, useState, useTransition } from "react";
import {
  connectChannel,
  fetchEmployee,
  fetchKbSources,
  fetchPacks,
  registerKbSource,
  saveEmployee,
  syncKb,
  type Employee,
  type KbSource,
  type PackHireView,
} from "@/lib/api";

type Props = { onSaved: () => void };

const FOUNDATION_SCOPE_PLACEHOLDER =
  "Answer from handbook · refuse if unknown · escalate on request";

export function HireScreen({ onSaved }: Props) {
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [packs, setPacks] = useState<PackHireView[]>([]);
  const [packId, setPackId] = useState<string>("");
  const [name, setName] = useState("Alex");
  const [jobScope, setJobScope] = useState("");
  const [emptyRetrievePolicy, setEmptyRetrievePolicy] = useState<
    "refuse" | "escalate"
  >("refuse");
  const [spaceKey, setSpaceKey] = useState("HANDBOOK");
  const [folderId, setFolderId] = useState("mock-folder-handbook");
  const [confluenceSource, setConfluenceSource] = useState<KbSource | null>(
    null,
  );
  const [driveSource, setDriveSource] = useState<KbSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const selectedPack = packs.find((p) => p.id === packId) ?? null;

  useEffect(() => {
    void fetchPacks()
      .then((r) => setPacks(r.packs.filter((p) => p.enabled)))
      .catch(() => {
        /* pack list optional on first paint */
      });
    void fetchEmployee()
      .then((e) => {
        setEmployee(e);
        setName(e.name);
        setJobScope(e.jobScope);
        setPackId(e.packId ?? "");
        setEmptyRetrievePolicy(e.emptyRetrievePolicy ?? "refuse");
      })
      .catch((err) => setError(String(err)));
    void fetchKbSources()
      .then((r) => {
        const cf = r.sources.find((s) => s.type === "confluence");
        if (cf) setConfluenceSource(cf);
        const gd = r.sources.find((s) => s.type === "google_drive");
        if (gd) setDriveSource(gd);
      })
      .catch(() => {
        /* KB list is optional on first paint */
      });
  }, []);

  function onPackChange(nextId: string) {
    setPackId(nextId);
    const pack = packs.find((p) => p.id === nextId);
    if (pack?.defaultJobScope) {
      setJobScope(pack.defaultJobScope);
    } else if (!nextId) {
      setJobScope(
        "Answer from the office handbook. Refuse if unknown. Escalate on request.",
      );
    }
  }

  function saveAndSync() {
    setError(null);
    startTransition(async () => {
      try {
        await saveEmployee({
          name,
          jobScope,
          packId: packId || null,
          emptyRetrievePolicy,
        });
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

        let driveId = driveSource?.id;
        if (!driveId && folderId.trim()) {
          const created = await registerKbSource({
            type: "google_drive",
            config: {
              folderId: folderId.trim(),
              title: `Google Drive · ${folderId.trim()}`,
            },
          });
          driveId = created.id;
        }

        const sources = await fetchKbSources();
        const cf =
          sources.sources.find((s) => s.id === confluenceId) ??
          sources.sources.find((s) => s.type === "confluence");
        if (cf) {
          const synced = await syncKb(cf.id);
          setConfluenceSource(synced.source);
        }

        const gd =
          sources.sources.find((s) => s.id === driveId) ??
          sources.sources.find((s) => s.type === "google_drive");
        if (gd) {
          const synced = await syncKb(gd.id);
          setDriveSource(synced.source);
        }

        if (!cf && !gd) {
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
  const driveStatus = driveSource?.status ?? "not connected";
  const hireSubtitle = selectedPack
    ? selectedPack.description || selectedPack.name
    : "Foundation hire — handbook Q&A only";

  return (
    <section>
      <h1 className="screen-title">Hire / Connect</h1>
      <p className="screen-lede">
        Name the employee, pick a role pack, connect channels and knowledge —
        then Save & sync.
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
            <div className="quiet">{hireSubtitle}</div>
          </div>
        </div>

        <div className="field">
          <label htmlFor="hire-pack">Role pack</label>
          <select
            id="hire-pack"
            value={packId}
            onChange={(e) => onPackChange(e.target.value)}
          >
            <option value="">Foundation (handbook Q&A)</option>
            {packs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {selectedPack?.description ? (
            <p className="quiet" style={{ marginTop: "0.35rem", fontSize: "0.85rem" }}>
              {selectedPack.description}
            </p>
          ) : null}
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
            placeholder={
              selectedPack?.defaultJobScope || FOUNDATION_SCOPE_PLACEHOLDER
            }
          />
          <p className="quiet" style={{ marginTop: "0.35rem", fontSize: "0.85rem" }}>
            Job-scope prose is guidance only — it is not NLP-enforced.
          </p>
        </div>

        <div className="field">
          <label htmlFor="hire-empty-retrieve">When handbook has no answer</label>
          <select
            id="hire-empty-retrieve"
            value={emptyRetrievePolicy}
            onChange={(e) =>
              setEmptyRetrievePolicy(
                e.target.value === "escalate" ? "escalate" : "refuse",
              )
            }
          >
            <option value="refuse">Refuse (cite-or-refuse)</option>
            <option value="escalate">Escalate to a human</option>
          </select>
          <p className="quiet" style={{ marginTop: "0.35rem", fontSize: "0.85rem" }}>
            Applies on the next Chat turn without restarting the API. Process
            env is fallback only when this is unset.
          </p>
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
            const tone =
              status === "connected" ||
              status === "sandbox" ||
              status === "mailpit"
                ? "ok"
                : status === "stub" || status === "—"
                  ? "warn"
                  : undefined;
            const credentialHint =
              key === "portal"
                ? "Always on for local demo — no external credentials."
                : key === "sms"
                  ? status === "connected" || status === "sandbox"
                    ? "Twilio wired (sandbox OK for pilot rehearsals)."
                    : "Stub until Twilio creds in .env — see credentials checklist."
                  : key === "email"
                    ? status === "connected" || status === "mailpit"
                      ? "Mailpit/SMTP local path — Postmark for production."
                      : "Stub until email provider creds — bind an office inbox you already own."
                    : status === "sandbox"
                      ? "Twilio WhatsApp sandbox — production WABA is credential-gated."
                      : "Spike/stub until WABA — portal + SMS + email still hit Foundation exit.";
            return (
              <div className="connect-row connect-row--stacked" key={key}>
                <div className="connect-row-main">
                  <span>{displayLabel}</span>
                  <span className="status-dot" data-tone={tone}>
                    {status}
                  </span>
                </div>
                <p className="quiet connect-row-hint">{credentialHint}</p>
              </div>
            );
          })}
          <p className="quiet" style={{ marginTop: "0.55rem", fontSize: "0.85rem" }}>
            Live Twilio / Postmark / WhatsApp WABA / Bedrock AU stay behind the
            credentials checklist — Save & sync still works on stubs for demo.
          </p>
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
          <div className="field" style={{ marginTop: "0.75rem" }}>
            <label htmlFor="hire-drive-folder">
              Google Drive folder id (second KB)
            </label>
            <input
              id="hire-drive-folder"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              placeholder="mock-folder-handbook"
              disabled={Boolean(driveSource)}
            />
          </div>
          <div className="connect-row">
            <span>Google Drive</span>
            <span
              className="status-dot"
              data-tone={driveSource?.status === "healthy" ? "ok" : undefined}
            >
              {driveStatus}
            </span>
          </div>
          <p className="quiet" style={{ marginTop: "0.35rem", fontSize: "0.85rem" }}>
            Defaults <code>CONFLUENCE_MODE=mock</code> /{" "}
            <code>GOOGLE_DRIVE_MODE=mock</code> sync fixture docs (no live
            network). Set live credentials in <code>.env</code> for real spaces
            or folders.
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
