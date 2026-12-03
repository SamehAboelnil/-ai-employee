"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  fetchKbSources,
  formatAedt,
  registerKbSource,
  syncKb,
  type KbSource,
} from "@/lib/api";

export function KbSyncScreen() {
  const [sources, setSources] = useState<KbSource[]>([]);
  const [spaceKey, setSpaceKey] = useState("HANDBOOK");
  const [folderId, setFolderId] = useState("mock-folder-handbook");
  const [uploadTitle, setUploadTitle] = useState("Office FAQ upload");
  const [uploadContent, setUploadContent] = useState(
    "# Office hours\n\nWe are open Monday–Friday 9:00–17:00 Australia/Sydney.",
  );
  const [urlValue, setUrlValue] = useState("https://example.com/handbook");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = useCallback(() => {
    void fetchKbSources()
      .then((r) => setSources(r.sources))
      .catch((err) => setError(String(err)));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function resync(source: KbSource) {
    setError(null);
    startTransition(async () => {
      try {
        const res = await syncKb(source.id);
        setSources((prev) =>
          prev.map((s) => (s.id === source.id ? res.source : s)),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function connectConfluence() {
    setError(null);
    startTransition(async () => {
      try {
        const created = await registerKbSource({
          type: "confluence",
          config: {
            spaceKey: spaceKey.trim() || "HANDBOOK",
            title: `Confluence · ${spaceKey.trim() || "HANDBOOK"}`,
          },
        });
        const synced = await syncKb(created.id);
        setSources((prev) => {
          const without = prev.filter((s) => s.id !== synced.source.id);
          return [...without, { ...synced.source, type: "confluence" }];
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function connectDrive() {
    setError(null);
    startTransition(async () => {
      try {
        const created = await registerKbSource({
          type: "google_drive",
          config: {
            folderId: folderId.trim() || "mock-folder-handbook",
            title: `Google Drive · ${folderId.trim() || "mock-folder-handbook"}`,
          },
        });
        const synced = await syncKb(created.id);
        setSources((prev) => {
          const without = prev.filter((s) => s.id !== synced.source.id);
          return [...without, { ...synced.source, type: "google_drive" }];
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function connectUpload() {
    setError(null);
    startTransition(async () => {
      try {
        const created = await registerKbSource({
          type: "upload",
          config: {
            title: uploadTitle.trim() || "Upload",
            filename: `${(uploadTitle.trim() || "upload").replace(/\s+/g, "-").toLowerCase()}.md`,
            content: uploadContent,
            contentType: "text/markdown",
          },
        });
        const synced = await syncKb(created.id);
        setSources((prev) => {
          const without = prev.filter((s) => s.id !== synced.source.id);
          return [...without, { ...synced.source, type: "upload" }];
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function connectUrl() {
    setError(null);
    startTransition(async () => {
      try {
        const created = await registerKbSource({
          type: "url",
          config: {
            url: urlValue.trim(),
            title: `URL · ${urlValue.trim()}`,
          },
        });
        const synced = await syncKb(created.id);
        setSources((prev) => {
          const without = prev.filter((s) => s.id !== synced.source.id);
          return [...without, { ...synced.source, type: "url" }];
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  const hasConfluence = sources.some((s) => s.type === "confluence");
  const hasDrive = sources.some((s) => s.type === "google_drive");
  const primary =
    sources.find((s) => s.type === "upload") ??
    sources.find((s) => s.type === "url") ??
    sources.find((s) => s.type === "confluence") ??
    sources.find((s) => s.type === "google_drive") ??
    sources[0] ??
    null;
  const healthy = primary?.status === "healthy";

  return (
    <section>
      <h1 className="screen-title">KB Sync</h1>
      <p className="screen-lede">
        Confirm sync health and preview what citations look like in Chat.
        Upload and URL always ship; Confluence and Google Drive work offline in
        mock mode.
      </p>

      <div className="panel-block" style={{ maxWidth: 640, marginBottom: "1rem" }}>
        <div className="field">
          <label htmlFor="kb-upload-title">Upload title</label>
          <input
            id="kb-upload-title"
            value={uploadTitle}
            onChange={(e) => setUploadTitle(e.target.value)}
            placeholder="Office FAQ upload"
          />
        </div>
        <div className="field">
          <label htmlFor="kb-upload-content">Upload markdown / text</label>
          <textarea
            id="kb-upload-content"
            value={uploadContent}
            onChange={(e) => setUploadContent(e.target.value)}
            rows={5}
          />
        </div>
        <button
          className="btn-primary"
          disabled={pending || !uploadContent.trim()}
          onClick={connectUpload}
        >
          {pending ? "Ingesting…" : "Ingest upload →"}
        </button>
      </div>

      <div className="panel-block" style={{ maxWidth: 640, marginBottom: "1rem" }}>
        <div className="field">
          <label htmlFor="kb-url">URL source</label>
          <input
            id="kb-url"
            value={urlValue}
            onChange={(e) => setUrlValue(e.target.value)}
            placeholder="https://example.com/handbook"
          />
        </div>
        <button
          className="btn-secondary"
          disabled={pending || !/^https?:\/\//i.test(urlValue.trim())}
          onClick={connectUrl}
        >
          {pending ? "Fetching…" : "Ingest URL →"}
        </button>
      </div>

      <div className="kb-hero">
        <div
          className="hero-status"
          data-tone={healthy ? "ok" : "danger"}
        >
          Sync: {healthy ? "Healthy" : primary?.status ?? "…"}
        </div>
        <span className="quiet">
          Last sync {formatAedt(primary?.syncedAt)} (Australia/Sydney)
        </span>
      </div>

      {!hasConfluence ? (
        <div className="panel-block" style={{ maxWidth: 640, marginBottom: "1rem" }}>
          <div className="field">
            <label htmlFor="kb-confluence-space">Connect Confluence space</label>
            <input
              id="kb-confluence-space"
              value={spaceKey}
              onChange={(e) => setSpaceKey(e.target.value)}
              placeholder="HANDBOOK"
            />
          </div>
          <button
            className="btn-primary"
            disabled={pending || !spaceKey.trim()}
            onClick={connectConfluence}
          >
            {pending ? "Connecting…" : "Connect Confluence →"}
          </button>
        </div>
      ) : null}

      {!hasDrive ? (
        <div className="panel-block" style={{ maxWidth: 640, marginBottom: "1rem" }}>
          <div className="field">
            <label htmlFor="kb-drive-folder">Connect Google Drive folder</label>
            <input
              id="kb-drive-folder"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              placeholder="mock-folder-handbook"
            />
          </div>
          <button
            className="btn-primary"
            disabled={pending || !folderId.trim()}
            onClick={connectDrive}
          >
            {pending ? "Connecting…" : "Connect Google Drive →"}
          </button>
        </div>
      ) : null}

      {sources.length > 0 ? (
        sources.map((source) => (
          <div
            className="panel-block"
            key={source.id}
            style={{ maxWidth: 640, marginBottom: "0.85rem" }}
          >
            <div className="connect-row">
              <div>
                <div style={{ fontWeight: 650 }}>{source.filename}</div>
                <div className="quiet">
                  {source.type ?? "fixture"} · {source.chunkCount} chunks ·
                  indexed {source.lastJob?.indexed ?? "—"} · errors{" "}
                  {source.lastJob?.errors ?? "—"} ·{" "}
                  {source.lastJob?.durationMs ?? "—"}ms
                </div>
              </div>
              <button
                className="btn-secondary"
                disabled={pending}
                onClick={() => resync(source)}
              >
                {pending ? "Syncing…" : "Re-sync"}
              </button>
            </div>

            <div className="cite-preview">
              <div className="quiet" style={{ marginBottom: "0.35rem" }}>
                Preview citation
              </div>
              <div style={{ fontWeight: 650 }}>
                {source.previewCitation.title} ·{" "}
                {source.previewCitation.section}
              </div>
              <p style={{ margin: "0.4rem 0 0", lineHeight: 1.45 }}>
                {source.previewCitation.excerpt}
              </p>
            </div>
          </div>
        ))
      ) : (
        <p className="quiet">Loading sources…</p>
      )}
      {error ? <p className="err">{error}</p> : null}
    </section>
  );
}
