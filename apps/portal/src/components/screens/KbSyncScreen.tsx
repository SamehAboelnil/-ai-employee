"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  fetchKbSources,
  formatAedt,
  syncKb,
  type KbSource,
} from "@/lib/api";

export function KbSyncScreen() {
  const [source, setSource] = useState<KbSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = useCallback(() => {
    void fetchKbSources()
      .then((r) => setSource(r.sources[0] ?? null))
      .catch((err) => setError(String(err)));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function resync() {
    if (!source) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await syncKb(source.id);
        setSource(res.source);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  const healthy = source?.status === "healthy";

  return (
    <section>
      <h1 className="screen-title">KB Sync</h1>
      <p className="screen-lede">
        Confirm sync health and preview what citations look like in Chat.
      </p>

      <div className="kb-hero">
        <div
          className="hero-status"
          data-tone={healthy ? "ok" : "danger"}
        >
          Sync: {healthy ? "Healthy" : source?.status ?? "…"}
        </div>
        <span className="quiet">
          Last sync {formatAedt(source?.syncedAt)} (Australia/Sydney)
        </span>
      </div>

      {source ? (
        <div className="panel-block" style={{ maxWidth: 640 }}>
          <div className="connect-row">
            <div>
              <div style={{ fontWeight: 650 }}>{source.filename}</div>
              <div className="quiet">
                {source.chunkCount} chunks · indexed{" "}
                {source.lastJob?.indexed ?? "—"} · errors{" "}
                {source.lastJob?.errors ?? "—"} ·{" "}
                {source.lastJob?.durationMs ?? "—"}ms
              </div>
            </div>
            <button
              className="btn-secondary"
              disabled={pending}
              onClick={resync}
            >
              {pending ? "Syncing…" : "Re-sync"}
            </button>
          </div>

          <div className="cite-preview">
            <div className="quiet" style={{ marginBottom: "0.35rem" }}>
              Preview citation
            </div>
            <div style={{ fontWeight: 650 }}>
              {source.previewCitation.title} · {source.previewCitation.section}
            </div>
            <p style={{ margin: "0.4rem 0 0", lineHeight: 1.45 }}>
              {source.previewCitation.excerpt}
            </p>
          </div>
        </div>
      ) : (
        <p className="quiet">Loading source…</p>
      )}
      {error ? <p className="err">{error}</p> : null}
    </section>
  );
}
