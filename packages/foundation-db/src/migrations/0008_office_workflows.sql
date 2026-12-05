-- Office-bound configurable workflows (Foundation-safe playbooks).
CREATE TABLE IF NOT EXISTS office_workflows (
  id uuid PRIMARY KEY,
  office_id uuid NOT NULL REFERENCES offices (id),
  name text NOT NULL,
  description text,
  enabled boolean NOT NULL DEFAULT false,
  trigger_json jsonb NOT NULL,
  steps_json jsonb NOT NULL,
  guardrails_json jsonb,
  bind_to_pack_id text,
  template_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS office_workflows_office_idx
  ON office_workflows (office_id);
CREATE INDEX IF NOT EXISTS office_workflows_office_enabled_idx
  ON office_workflows (office_id, enabled);
