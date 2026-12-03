"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchEmployee,
  setApiRole,
  type Employee,
  type PortalRole,
} from "@/lib/api";
import {
  loadStoredRole,
  persistRole,
  PORTAL_ROLES,
  ROLE_LANDING,
  ROLE_SCREENS,
  roleLabel,
} from "@/lib/auth";
import { AuditScreen } from "@/components/screens/AuditScreen";
import { ChatScreen } from "@/components/screens/ChatScreen";
import { HireScreen } from "@/components/screens/HireScreen";
import { KbSyncScreen } from "@/components/screens/KbSyncScreen";
import { LiveScreen } from "@/components/screens/LiveScreen";

type Screen = "hire" | "kb" | "chat" | "live" | "audit";

const RAIL: { id: Screen; label: string }[] = [
  { id: "hire", label: "Hire / Connect" },
  { id: "kb", label: "KB Sync" },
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
] as const;

function statusLabel(status: Employee["status"] | undefined) {
  if (status === "paused") return "Paused";
  if (status === "needs_sync") return "Needs sync";
  return "On duty";
}

export function PortalShell() {
  const [role, setRole] = useState<PortalRole>("customer");
  const [screen, setScreen] = useState<Screen>("chat");
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [caseId, setCaseId] = useState<string | undefined>();
  const [auditHighlight, setAuditHighlight] = useState<string | undefined>();
  const [hydrated, setHydrated] = useState(false);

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

  useEffect(() => {
    if (!hydrated) return;
    refreshEmployee();
  }, [hydrated, refreshEmployee, role]);

  function switchRole(next: PortalRole) {
    setRole(next);
    setApiRole(next);
    persistRole(next);
    setScreen(ROLE_LANDING[next]);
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
    return {
      setup: screen === "hire" || Boolean(employee),
      ready: healthy,
      traffic: hasCase || screen === "chat",
      monitor: screen === "live" || screen === "audit",
      takeover: paused,
    };
  }, [caseId, employee, screen]);

  function openAudit(id: string, highlightType?: string) {
    setCaseId(id);
    setAuditHighlight(highlightType);
    setScreen("audit");
  }

  const canOps = role === "office_admin" || role === "ops";

  return (
    <div className="app-shell">
      <aside className="rail">
        <div className="rail-brand">
          <div className="avatar" aria-hidden>
            {employee?.avatarInitial ?? "A"}
          </div>
          <div>
            <div className="name">{employee?.name ?? "Alex"}</div>
            <div className="meta">
              {statusLabel(employee?.status)} · Northside
            </div>
          </div>
        </div>

        <nav className="rail-nav" aria-label="Portal screens">
          {railItems.map((item) => (
            <button
              key={item.id}
              type="button"
              data-active={screen === item.id}
              onClick={() => setScreen(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <p className="quiet" style={{ marginTop: "auto", fontSize: "0.78rem" }}>
          Foundation M0 · channels + KB only
        </p>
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
          {screen === "hire" && canOps ? (
            <HireScreen
              onSaved={() => {
                refreshEmployee();
                setScreen("kb");
              }}
            />
          ) : null}
          {screen === "kb" && canOps ? <KbSyncScreen /> : null}
          {screen === "chat" ? (
            <ChatScreen
              employeeName={employee?.name ?? "Alex"}
              onCaseOpened={setCaseId}
            />
          ) : null}
          {screen === "live" && canOps ? (
            <LiveScreen
              caseId={caseId}
              onCaseChange={setCaseId}
              onOpenAudit={openAudit}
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
