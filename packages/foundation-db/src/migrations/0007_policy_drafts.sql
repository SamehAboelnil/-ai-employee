-- Boss HITL → KB policy drafts (durable under Postgres).
-- Memory RuntimeStore keeps an in-process Map; PostgresRuntimeStore uses this table.
CREATE TABLE IF NOT EXISTS policy_drafts (
  id uuid PRIMARY KEY,
  office_id uuid NOT NULL REFERENCES offices (id),
  case_id uuid NOT NULL REFERENCES cases (id),
  message_id text NOT NULL,
  kind text NOT NULL DEFAULT 'kb_article',
  title text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by text,
  approved_at timestamptz,
  synced_at timestamptz,
  knowledge_source_id uuid,
  rejected_by text,
  rejected_at timestamptz
);

CREATE INDEX IF NOT EXISTS policy_drafts_office_idx ON policy_drafts (office_id);
CREATE INDEX IF NOT EXISTS policy_drafts_office_status_idx ON policy_drafts (office_id, status);
