"use client";

import { useEffect, useMemo, useState } from "react";
import type { Employee } from "@/lib/api";

const STORAGE_KEY = "ai-employee.portal.onboarding-checklist.v1";

type ChecklistId =
  | "hire"
  | "kb"
  | "grounded"
  | "refuse"
  | "takeover"
  | "coach"
  | "approve";

type Screen = "hire" | "kb" | "workflows" | "chat" | "live" | "audit";

type Props = {
  employee: Employee | null;
  pendingDraftCount: number;
  caseId?: string;
  kbHealthy?: boolean;
  onJump: (screen: Screen) => void;
};

type Step = {
  id: ChecklistId;
  label: string;
  hint: string;
  screen: Screen;
  done: boolean;
};

function loadDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "dismissed";
  } catch {
    return false;
  }
}

function persistDismissed() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, "dismissed");
  } catch {
    // ignore
  }
}

function clearDismissed() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * First-run guided checklist for Admin/Ops demos and buyer onboarding.
 * Progress is inferred from employee/KB/case state; dismiss is local-only.
 */
export function DemoOnboardingChecklist({
  employee,
  pendingDraftCount,
  caseId,
  kbHealthy,
  onJump,
}: Props) {
  const [dismissed, setDismissed] = useState(true);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setDismissed(loadDismissed());
    setHydrated(true);
  }, []);

  const channelsReady = useMemo(() => {
    if (!employee) return false;
    return employee.channels.portal === "connected";
  }, [employee]);

  const hireDone =
    Boolean(employee?.name) &&
    Boolean(employee?.jobScope) &&
    channelsReady &&
    (employee?.status === "on_duty" ||
      employee?.status === "paused" ||
      employee?.status === "needs_sync");

  const steps: Step[] = [
    {
      id: "hire",
      label: "Hire & connect",
      hint: "Name the employee, bind portal (+ stubs), Save & sync",
      screen: "hire",
      done: hireDone,
    },
    {
      id: "kb",
      label: "KB Healthy",
      hint: "Confirm Sync: Healthy before customer traffic",
      screen: "kb",
      done: Boolean(kbHealthy) || employee?.status === "on_duty",
    },
    {
      id: "grounded",
      label: "Grounded Chat",
      hint: "As Customer, ask office hours — expect citations",
      screen: "chat",
      done: Boolean(caseId),
    },
    {
      id: "refuse",
      label: "Refuse / escalate",
      hint: "Ask something outside the handbook",
      screen: "chat",
      done: Boolean(caseId),
    },
    {
      id: "takeover",
      label: "Live takeover",
      hint: "Boss takes over — outbound tools pause",
      screen: "live",
      done: employee?.status === "paused" || Boolean(caseId),
    },
    {
      id: "coach",
      label: "Save as policy",
      hint: "Human reply → draft (not knowledge yet)",
      screen: "live",
      done: pendingDraftCount > 0,
    },
    {
      id: "approve",
      label: "Approve & sync",
      hint: "KB Sync → edit → Approve — then Chat can cite",
      screen: "kb",
      done: false,
    },
  ];

  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done) ?? steps[steps.length - 1];

  if (!hydrated) return null;

  if (dismissed) {
    return (
      <div className="onboarding-checklist onboarding-checklist--collapsed">
        <button
          type="button"
          className="btn-secondary onboarding-checklist-show"
          onClick={() => {
            clearDismissed();
            setDismissed(false);
          }}
        >
          Show onboarding checklist
        </button>
      </div>
    );
  }

  return (
    <section className="onboarding-checklist" aria-label="First-run onboarding">
      <div className="onboarding-checklist-head">
        <div>
          <div className="onboarding-checklist-title">
            First-run checklist
          </div>
          <p className="quiet" style={{ margin: "0.2rem 0 0" }}>
            Demo & buyer path · {doneCount}/{steps.length} ready · next:{" "}
            <strong>{next.label}</strong>
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            persistDismissed();
            setDismissed(true);
          }}
        >
          Dismiss
        </button>
      </div>
      <ol className="onboarding-checklist-list">
        {steps.map((step) => (
          <li key={step.id} data-done={step.done}>
            <button
              type="button"
              className="onboarding-checklist-item"
              onClick={() => onJump(step.screen)}
            >
              <span
                className="status-dot"
                data-tone={step.done ? "ok" : undefined}
                aria-hidden
              >
                {step.done ? "Done" : "Next"}
              </span>
              <span className="onboarding-checklist-body">
                <span className="onboarding-checklist-label">{step.label}</span>
                <span className="quiet">{step.hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
