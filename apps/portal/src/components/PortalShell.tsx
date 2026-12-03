"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchEmployee,
  type Employee,
  type PortalRole,
} from "@/lib/api";
import { AuditScreen } from "@/components/screens/AuditScreen";
import { ChatScreen } from "@/components/screens/ChatScreen";
import { HireScreen } from "@/components/screens/HireScreen";
import { KbSyncScreen } from "@/components/screens/KbSyncScreen";
import { LiveScreen } from "@/components/screens/LiveScreen";

type Screen = "hire" | "kb" | "chat" | "live" | "audit";

const ROLE_LANDING: Record<PortalRole, Screen> = {
  customer: "chat",
  admin: "hire",
  ops: "live",
};

const RAIL: { id: Screen; label: string; roles: PortalRole[] }[] = [
  { id: "hire", label: "Hire / Connect", roles: ["admin", "ops"] },
  { id: "kb", label: "KB Sync", roles: ["admin", "ops"] },
  { id: "chat", label: "Chat", roles: ["customer", "admin", "ops"] },
  { id: "live", label: "Live", roles: ["admin", "ops"] },
  { id: "audit", label: "Audit", roles: ["admin", "ops"] },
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

  const refreshEmployee = useCallback(() => {
    void fetchEmployee()
      .then(setEmployee)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshEmployee();
  }, [refreshEmployee]);

  function switchRole(next: PortalRole) {
    setRole(next);
    setScreen(ROLE_LANDING[next]);
  }

  const railItems = useMemo(
    () => RAIL.filter((r) => r.roles.includes(role)),
    [role],
  );

  const loopOn = useMemo(() => {
    const hasCase = Boolean(caseId);
    const paused = employee?.status === "paused";
    const healthy = employee?.status === "on_duty" || employee?.status === "paused";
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
            {(
              [
                ["customer", "Customer"],
                ["admin", "Office Admin"],
                ["ops", "Ops"],
              ] as const
            ).map(([id, label]) => (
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
            Viewing as:{" "}
            {role === "customer"
              ? "Customer"
              : role === "admin"
                ? "Office Admin"
                : "Ops"}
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
          {screen === "hire" ? (
            <HireScreen
              onSaved={() => {
                refreshEmployee();
                setScreen("kb");
              }}
            />
          ) : null}
          {screen === "kb" ? <KbSyncScreen /> : null}
          {screen === "chat" ? (
            <ChatScreen
              employeeName={employee?.name ?? "Alex"}
              onCaseOpened={setCaseId}
            />
          ) : null}
          {screen === "live" && (role === "admin" || role === "ops") ? (
            <LiveScreen
              caseId={caseId}
              onCaseChange={setCaseId}
              onOpenAudit={openAudit}
              role={role}
            />
          ) : null}
          {screen === "audit" && (role === "admin" || role === "ops") ? (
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
