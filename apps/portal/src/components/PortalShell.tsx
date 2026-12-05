"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchEmployee,
  fetchEmployeePresence,
  fetchOfficeHealth,
  fetchOfficeMetrics,
  listPolicyDrafts,
  officeHealthTone,
  setApiRole,
  type Employee,
  type OfficeHealth,
  type OfficeMetrics,
  type PortalRole,
  type PresenceState,
} from "@/lib/api";
import {
  loadStoredRole,
  persistRole,
  PORTAL_ROLES,
  ROLE_LANDING,
  ROLE_SCREENS,
  roleLabel,
} from "@/lib/auth";
import { DemoOnboardingChecklist } from "@/components/DemoOnboardingChecklist";
import { AuditScreen } from "@/components/screens/AuditScreen";
import { ChatScreen } from "@/components/screens/ChatScreen";
import { HireScreen } from "@/components/screens/HireScreen";
import { KbSyncScreen } from "@/components/screens/KbSyncScreen";
import { LiveScreen } from "@/components/screens/LiveScreen";
import { WorkflowsScreen } from "@/components/screens/WorkflowsScreen";

type Screen = "hire" | "kb" | "workflows" | "chat" | "live" | "audit";

const RAIL: { id: Screen; label: string }[] = [
  { id: "hire", label: "Hire / Connect" },
  { id: "kb", label: "KB Sync" },
  { id: "workflows", label: "Workflows" },
  { id: "chat", label: "Chat" },
  { id: "live", label: "Live" },
  { id: "audit", label: "Audit" },
];

const LOOP = [
  { id: "setup", label: "Setup" },
  { id: "ready", label: "Ready" },
  { id: "traffic", label: "Traffic" },
  { id: "monitor", label: "Monitor" },
  { id: "takeover", label: "Takeover" },
  { id: "coach", label: "Coach→KB" },
] as const;

const HEALTH_POLL_MS = 45_000;

function statusLabel(status: Employee["status"] | undefined) {
  if (status === "paused") return "Paused";
  if (status === "needs_sync") return "Needs sync";
  return "On duty";
}

function presenceLabel(state: PresenceState | null | undefined) {
  if (state === "working") return "Working";
  if (state === "paused") return "Paused · human";
  if (state === "idle") return "Idle";
  return null;
}

function pct(rate: number | null | undefined): string {
  if (rate == null) return "—";
  return `${Math.round(rate * 100)}%`;
}

function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60_000).toFixed(1)}m`;
}

export function PortalShell() {
  const [role, setRole] = useState<PortalRole>("customer");
  const [screen, setScreen] = useState<Screen>("chat");
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [officeHealth, setOfficeHealth] = useState<OfficeHealth | null>(null);
  const [officeMetrics, setOfficeMetrics] = useState<OfficeMetrics | null>(null);
  const [healthExpanded, setHealthExpanded] = useState(false);
  const [pendingDraftCount, setPendingDraftCount] = useState(0);
  const [highlightDraftId, setHighlightDraftId] = useState<string | undefined>();
  const [caseId, setCaseId] = useState<string | undefined>();
  const [auditHighlight, setAuditHighlight] = useState<string | undefined>();
  const [hydrated, setHydrated] = useState(false);
  const [railPresence, setRailPresence] = useState<PresenceState | null>(null);

  useEffect(() => {
    const stored = loadStoredRole();
    setRole(stored);
    setApiRole(stored);
    setScreen(ROLE_LANDING[stored]);
    setHydrated(true);
  }, []);

  const refreshEmployee = useCallback(() => {
    void fetchEmployee()
      .then(setEmployee)
      .catch(() => undefined);
  }, []);

  const refreshOfficeHealth = useCallback(() => {
    if (role !== "office_admin" && role !== "ops") {
      setOfficeHealth(null);
      setOfficeMetrics(null);
      return;
    }
    void fetchOfficeHealth()
      .then((res) => setOfficeHealth(res.health))
      .catch(() => setOfficeHealth(null));
    void fetchOfficeMetrics()
      .then((res) => setOfficeMetrics(res.metrics))
      .catch(() => setOfficeMetrics(null));
  }, [role]);

  const refreshPendingDrafts = useCallback(() => {
    if (role !== "office_admin" && role !== "ops") {
      setPendingDraftCount(0);
      return;
    }
    void listPolicyDrafts()
      .then((res) => {
        const n = res.drafts.filter(
          (d) => d.status === "draft" || d.status === "approved",
        ).length;
        setPendingDraftCount(n);
      })
      .catch(() => setPendingDraftCount(0));
  }, [role]);

  useEffect(() => {
    if (!hydrated) return;
    refreshEmployee();
    refreshOfficeHealth();
    refreshPendingDrafts();
  }, [
    hydrated,
    refreshEmployee,
    refreshOfficeHealth,
    refreshPendingDrafts,
    role,
  ]);

  // Soft poll while Admin/Ops rail is mounted — living signal after traffic/sync.
  useEffect(() => {
    if (!hydrated) return;
    if (role !== "office_admin" && role !== "ops") return;
    const id = window.setInterval(() => {
      refreshOfficeHealth();
      refreshPendingDrafts();
    }, HEALTH_POLL_MS);
    return () => window.clearInterval(id);
  }, [hydrated, role, refreshOfficeHealth, refreshPendingDrafts]);

  // Rail presence cue (Should) — Working / Idle / Paused for the hire.
  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    const tick = () => {
      void fetchEmployeePresence(caseId ? { caseId } : undefined)
        .then((p) => {
          if (!cancelled) setRailPresence(p.presence);
        })
        .catch(() => {
          if (!cancelled) setRailPresence(null);
        });
    };
    tick();
    const id = window.setInterval(tick, 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [hydrated, caseId, role, screen]);

  function switchRole(next: PortalRole) {
    setRole(next);
    setApiRole(next);
    persistRole(next);
    setScreen(ROLE_LANDING[next]);
    setHealthExpanded(false);
  }

  const railItems = useMemo(
    () => RAIL.filter((r) => ROLE_SCREENS[role].includes(r.id)),
    [role],
  );

  const loopOn = useMemo(() => {
    const hasCase = Boolean(caseId);
    const paused = employee?.status === "paused";
    const healthy =
      employee?.status === "on_duty" || employee?.status === "paused";
    const coaching =
      pendingDraftCount > 0 || screen === "kb" || (paused && hasCase);
    return {
      setup: screen === "hire" || Boolean(employee),
      ready: healthy,
      traffic: hasCase || screen === "chat",
      monitor: screen === "live" || screen === "audit",
      takeover: paused,
      coach: coaching,
    };
  }, [caseId, employee, pendingDraftCount, screen]);

  const kbHealthy = useMemo(() => {
    if (!officeHealth) return employee?.status === "on_duty";
    const knowledge = officeHealth.checks.find((c) => c.id === "knowledge");
    return knowledge?.tone === "green";
  }, [employee?.status, officeHealth]);

  function openAudit(id: string, highlightType?: string) {
    setCaseId(id);
    setAuditHighlight(highlightType);
    setScreen("audit");
  }

  const canOps = role === "office_admin" || role === "ops";
  const railPresenceLabel = presenceLabel(railPresence);

  function openHealthTarget() {
    setHealthExpanded((v) => !v);
  }

  function jumpFromHealthCheck(checkId: OfficeHealth["checks"][number]["id"]) {
    if (checkId === "knowledge") setScreen("kb");
    else if (checkId === "agent") setScreen("live");
    else setScreen("hire");
  }

  function reviewKbSync(draftId: string) {
    setHighlightDraftId(draftId);
    setScreen("kb");
    refreshPendingDrafts();
  }

  return (
    <div className="app-shell">
      <aside className="rail">
        <div className="rail-product" aria-label="Product">
          AI Employee <span>· office</span>
        </div>
        <div
          className="rail-brand"
          data-presence={railPresence ?? undefined}
        >
          <div className="avatar" aria-hidden>
            {employee?.avatarInitial ?? "A"}
          </div>
          <div>
            <div className="name">{employee?.name ?? "Alex"}</div>
            <div className="meta">
              {railPresenceLabel ? `${railPresenceLabel} · ` : ""}
              {statusLabel(employee?.status)} · Northside
            </div>
          </div>
        </div>

        {canOps ? (
          <div className="office-health-block">
            <button
              type="button"
              className="office-health-chip"
              onClick={openHealthTarget}
              aria-expanded={healthExpanded}
              title={
                officeHealth
                  ? officeHealth.checks
                      .map((c) => `${c.label}: ${c.detail}`)
                      .join(" · ")
                  : "Office health"
              }
              aria-label={
                officeHealth
                  ? `Office health: ${officeHealth.summary}`
                  : "Office health unavailable"
              }
            >
              <span
                className="status-dot"
                data-tone={officeHealthTone(officeHealth?.overall) ?? undefined}
              >
                {officeHealth?.summary ?? "Health…"}
              </span>
            </button>
            {healthExpanded && officeHealth ? (
              <ul className="office-health-checks">
                {officeHealth.checks.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="office-health-check"
                      onClick={() => jumpFromHealthCheck(c.id)}
                    >
                      <span
                        className="status-dot"
                        data-tone={officeHealthTone(c.tone)}
                      >
                        {c.label}
                      </span>
                      <span className="quiet office-health-check-detail">
                        {c.detail}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {officeMetrics ? (
              <p
                className="quiet office-metrics-strip"
                title="Cite / refuse / soft-escalate / HITL + spend/hardship/policy rates"
              >
                Cite {pct(officeMetrics.rates.citeRate)}
                {" · "}
                Refuse {pct(officeMetrics.rates.refuseRate)}
                {" · "}
                Escalate {pct(officeMetrics.rates.softEscalateRate)}
                {" · "}
                HITL {pct(officeMetrics.rates.hitlRate)}
                {" · "}
                Spend {pct(officeMetrics.rates.spendCapPauseRate)}
                {" · "}
                Hardship {pct(officeMetrics.rates.hardshipStopRate)}
                {" · "}
                →Policy {pct(officeMetrics.rates.escalateToPolicyRate)}
                {" · "}
                Open {officeMetrics.openEscalations}
                {officeMetrics.hitlTiming.timeToHitlMsP50 != null
                  ? ` · t→HITL ${fmtMs(officeMetrics.hitlTiming.timeToHitlMsP50)}`
                  : ""}
                {officeMetrics.hitlTiming.timeInHitlMsP50 != null
                  ? ` · t∈HITL ${fmtMs(officeMetrics.hitlTiming.timeInHitlMsP50)}`
                  : ""}
              </p>
            ) : null}
          </div>
        ) : null}

        <nav className="rail-nav" aria-label="Portal screens">
          {railItems.map((item) => (
            <button
              key={item.id}
              type="button"
              data-active={screen === item.id}
              onClick={() => {
                setScreen(item.id);
                if (item.id !== "kb") setHighlightDraftId(undefined);
              }}
            >
              {item.label}
              {item.id === "kb" && pendingDraftCount > 0 ? (
                <span className="rail-badge" aria-label={`${pendingDraftCount} pending policy drafts`}>
                  {pendingDraftCount}
                </span>
              ) : null}
            </button>
          ))}
        </nav>

        <p className="rail-foot">Foundation · channels + KB</p>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="role-switch" role="group" aria-label="Role switcher">
            {PORTAL_ROLES.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                data-active={role === id}
                onClick={() => switchRole(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="viewing-as">
            Viewing as: {roleLabel(role)}
            <span className="quiet" style={{ marginLeft: "0.5rem" }}>
              (DEV_AUTH)
            </span>
          </div>
        </header>

        <div
          className="demo-banner"
          role="status"
          title="Seeded Northside Help Desk — LLM_MODE=mock, KB fixture/mock connectors, channel stubs until credentials"
        >
          <strong>Demo office</strong>
          <span>
            Northside · Alex · mock LLM/KB · channels stub/sandbox until live
            credentials (Twilio / Postmark / WABA / Bedrock AU)
          </span>
        </div>

        {role !== "customer" ? (
          <div className="loop-strip" aria-label="How this works">
            {LOOP.map((step, i) => (
              <span key={step.id}>
                {i > 0 ? " → " : null}
                <span data-on={loopOn[step.id]}>{step.label}</span>
              </span>
            ))}
          </div>
        ) : null}

        <div className="content">
          {canOps ? (
            <DemoOnboardingChecklist
              employee={employee}
              pendingDraftCount={pendingDraftCount}
              caseId={caseId}
              kbHealthy={kbHealthy}
              onJump={setScreen}
            />
          ) : null}
          {screen === "hire" && canOps ? (
            <HireScreen
              onSaved={() => {
                refreshEmployee();
                refreshOfficeHealth();
                setScreen("kb");
              }}
            />
          ) : null}
          {screen === "kb" && canOps ? (
            <KbSyncScreen
              highlightDraftId={highlightDraftId}
              onSynced={() => {
                refreshOfficeHealth();
                refreshPendingDrafts();
              }}
            />
          ) : null}
          {screen === "workflows" && canOps ? <WorkflowsScreen /> : null}
          {screen === "chat" ? (
            <ChatScreen
              employeeName={employee?.name ?? "Alex"}
              onCaseOpened={setCaseId}
              onTurnComplete={
                canOps
                  ? () => {
                      refreshOfficeHealth();
                    }
                  : undefined
              }
            />
          ) : null}
          {screen === "live" && canOps ? (
            <LiveScreen
              caseId={caseId}
              onCaseChange={setCaseId}
              onOpenAudit={openAudit}
              onReviewKbSync={reviewKbSync}
              onOfficeActivity={() => {
                refreshOfficeHealth();
                refreshPendingDrafts();
                refreshEmployee();
              }}
              role={role}
            />
          ) : null}
          {screen === "audit" && canOps ? (
            <AuditScreen
              caseId={caseId}
              highlightType={auditHighlight}
              onCaseChange={setCaseId}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
