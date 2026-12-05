"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createWorkflowFromTemplate,
  deleteWorkflow,
  disableWorkflow,
  enableWorkflow,
  listWorkflowTemplates,
  listWorkflows,
  updateWorkflow,
  type OfficeWorkflow,
  type WorkflowTemplate,
} from "@/lib/api";

function triggerLabel(trigger: OfficeWorkflow["trigger"]): string {
  if (trigger.kind === "intent_keyword") {
    return `Keywords · ${(trigger.keywords ?? []).slice(0, 3).join(", ")}`;
  }
  if (trigger.kind === "case_channel") {
    return `Channel · ${(trigger.channels ?? []).join(", ")}`;
  }
  if (trigger.kind === "empty_retrieve") return "Empty handbook";
  if (trigger.kind === "after_hours") {
    return `After hours · ${trigger.timezone ?? "Australia/Sydney"} ${trigger.startHour ?? 9}–${trigger.endHour ?? 17}`;
  }
  return trigger.kind;
}

function stepsLabel(steps: OfficeWorkflow["steps"]): string {
  return steps.map((s) => s.type).join(" → ");
}

export function WorkflowsScreen() {
  const [workflows, setWorkflows] = useState<OfficeWorkflow[]>([]);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [w, t] = await Promise.all([
        listWorkflows(),
        listWorkflowTemplates(),
      ]);
      setWorkflows(w.workflows);
      setTemplates(t.templates);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflows");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selected = useMemo(
    () => workflows.find((w) => w.id === selectedId) ?? null,
    [workflows, selectedId],
  );

  useEffect(() => {
    if (!selected) return;
    setEditName(selected.name);
    setEditDescription(selected.description ?? "");
  }, [selected]);

  async function toggleEnabled(wf: OfficeWorkflow) {
    setPending(true);
    try {
      if (wf.enabled) await disableWorkflow(wf.id);
      else await enableWorkflow(wf.id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Toggle failed");
    } finally {
      setPending(false);
    }
  }

  async function addFromTemplate(key: string) {
    setPending(true);
    try {
      const res = await createWorkflowFromTemplate({ templateKey: key });
      await refresh();
      setSelectedId(res.workflow.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed");
    } finally {
      setPending(false);
    }
  }

  async function saveEdits() {
    if (!selected) return;
    setPending(true);
    try {
      await updateWorkflow(selected.id, {
        name: editName.trim() || selected.name,
        description: editDescription.trim() || null,
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setPending(false);
    }
  }

  async function removeSelected() {
    if (!selected) return;
    setPending(true);
    try {
      await deleteWorkflow(selected.id);
      setSelectedId(undefined);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setPending(false);
    }
  }

  const unusedTemplates = templates.filter(
    (t) => !workflows.some((w) => w.templateKey === t.key),
  );

  return (
    <section className="screen" aria-labelledby="workflows-title">
      <header className="screen-header">
        <h1 id="workflows-title">Workflows</h1>
        <p className="lede">
          Named office playbooks bound to this hire — triggers, allowlisted
          steps, guardrails. Not a free-form automation builder. Changes apply
          on the next Chat turn; nothing learns from DMs alone.
        </p>
      </header>

      {error ? (
        <p className="quiet" role="alert">
          {error}
        </p>
      ) : null}

      <div className="workflows-layout">
        <div className="workflows-list">
          <div className="section-label">Office playbooks</div>
          {workflows.length === 0 ? (
            <p className="quiet">No workflows yet — add one from a template.</p>
          ) : (
            <ul className="workflows-rows">
              {workflows.map((wf) => (
                <li key={wf.id}>
                  <button
                    type="button"
                    className="workflow-row"
                    data-active={selectedId === wf.id}
                    onClick={() => setSelectedId(wf.id)}
                  >
                    <span className="workflow-row-main">
                      <strong>{wf.name}</strong>
                      <span className="quiet">{triggerLabel(wf.trigger)}</span>
                    </span>
                    <span
                      className="status-dot"
                      data-tone={wf.enabled ? "ok" : "warn"}
                    >
                      {wf.enabled ? "On" : "Off"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {unusedTemplates.length > 0 ? (
            <div className="workflows-templates">
              <div className="section-label">Add from template</div>
              <ul className="workflows-template-list">
                {unusedTemplates.map((t) => (
                  <li key={t.key}>
                    <button
                      type="button"
                      className="ghost-btn"
                      disabled={pending}
                      onClick={() => void addFromTemplate(t.key)}
                    >
                      {t.name}
                      <span className="quiet"> · {t.source}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="workflows-detail">
          {selected ? (
            <>
              <div className="section-label">Edit</div>
              <div className="field">
                <label htmlFor="wf-name">Name</label>
                <input
                  id="wf-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="wf-desc">Description</label>
                <textarea
                  id="wf-desc"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  rows={3}
                />
              </div>
              <p className="quiet">
                Trigger: {triggerLabel(selected.trigger)}
                <br />
                Steps: {stepsLabel(selected.steps)}
                {selected.bindToPackId
                  ? ` · Pack ${selected.bindToPackId}`
                  : ""}
                {selected.templateKey ? ` · ${selected.templateKey}` : ""}
              </p>
              <div className="btn-row">
                <button
                  type="button"
                  className="primary"
                  disabled={pending}
                  onClick={() => void saveEdits()}
                >
                  Save
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void toggleEnabled(selected)}
                >
                  {selected.enabled ? "Disable" : "Enable"}
                </button>
                <button
                  type="button"
                  className="danger-text"
                  disabled={pending}
                  onClick={() => void removeSelected()}
                >
                  Delete
                </button>
              </div>
              <p className="quiet" style={{ marginTop: "0.75rem" }}>
                Try Chat with <code>workflow-demo-ping</code> when the demo
                playbook is enabled — Audit shows <code>workflow.matched</code>.
              </p>
            </>
          ) : (
            <p className="quiet">Select a playbook to edit, or add a template.</p>
          )}
        </div>
      </div>
    </section>
  );
}
