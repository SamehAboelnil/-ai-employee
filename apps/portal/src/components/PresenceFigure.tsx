"use client";

import type { PresenceState } from "@/lib/api";

type Props = {
  name: string;
  initial: string;
  state: PresenceState;
  statusLine: string;
  /** Slightly larger on Live panel */
  size?: "strip" | "panel";
};

/**
 * Third-person cool-mist desk figure — CSS perspective, not emoji / purple glow.
 * Working = lean + type; Idle = soft breath; Paused = still.
 */
export function PresenceFigure({
  name,
  initial,
  state,
  statusLine,
  size = "strip",
}: Props) {
  const label =
    state === "working"
      ? "Working"
      : state === "paused"
        ? "Paused"
        : "Idle";

  return (
    <div
      className="presence-figure"
      data-state={state}
      data-size={size}
      role="img"
      aria-label={`${name}: ${label}. ${statusLine}`}
    >
      <div className="presence-stage" aria-hidden>
        <div className="presence-desk" />
        <div className="presence-monitor">
          <span className="presence-screen" />
        </div>
        <div className="presence-person">
          <div className="presence-head">
            <span className="presence-initial">{initial}</span>
          </div>
          <div className="presence-torso" />
          <div className="presence-arm presence-arm-l" />
          <div className="presence-arm presence-arm-r" />
        </div>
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
