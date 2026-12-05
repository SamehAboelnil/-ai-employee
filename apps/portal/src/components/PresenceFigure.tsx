"use client";

import { useEffect, useRef } from "react";
import type { PresenceState } from "@/lib/api";

type Props = {
  name: string;
  initial: string;
  state: PresenceState;
  statusLine: string;
  /** HITL human when paused — Boss / Office Admin. */
  humanLabel?: string | null;
  /** Slightly larger on Live panel */
  size?: "strip" | "panel";
};

type SceneApi = {
  dispose: () => void;
  setState: (state: PresenceState) => void;
  setReducedMotion: (reduced: boolean) => void;
};

/**
 * Third-person cool-mist 3D lady at the desk (Three.js canvas).
 * Working = lean + typing loop; Idle = soft breath; Paused = still.
 * Honour prefers-reduced-motion (static poses).
 */
export function PresenceFigure({
  name,
  initial,
  state,
  statusLine,
  humanLabel,
  size = "strip",
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const apiRef = useRef<SceneApi | null>(null);

  const label =
    state === "working"
      ? "Working"
      : state === "paused"
        ? humanLabel
          ? `Paused · ${humanLabel}`
          : "Paused · human"
        : "Idle";

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let mq: MediaQueryList | null = null;
    let onMq: (() => void) | null = null;

    void import("./presenceLadyScene").then(({ mountPresenceLadyScene }) => {
      if (cancelled || !canvasRef.current) return;
      const api = mountPresenceLadyScene(canvasRef.current, state);
      apiRef.current = api;

      mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      const applyMq = () => api.setReducedMotion(mq?.matches ?? false);
      onMq = applyMq;
      applyMq();
      mq.addEventListener("change", applyMq);
    });

    return () => {
      cancelled = true;
      if (mq && onMq) mq.removeEventListener("change", onMq);
      apiRef.current?.dispose();
      apiRef.current = null;
    };
    // Mount once — state updates via setState below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    apiRef.current?.setState(state);
  }, [state]);

  return (
    <div
      className="presence-figure"
      data-state={state}
      data-size={size}
      role="img"
      aria-label={`${name}: ${label}. ${statusLine}`}
    >
      <div className="presence-stage" data-engine="three">
        <canvas
          ref={canvasRef}
          className="presence-canvas"
          aria-hidden
        />
        <span className="presence-badge" aria-hidden>
          {initial}
        </span>
      </div>
      <div className="presence-caption">
        <span className="presence-name">{name}</span>
        <span
          className="status-dot presence-state-dot"
          data-tone={
            state === "working" ? "ok" : state === "paused" ? "warn" : undefined
          }
          data-idle={state === "idle" ? "true" : undefined}
        >
          {label}
        </span>
        <span className="presence-status" aria-live="polite">
          {statusLine}
        </span>
      </div>
    </div>
  );
}
