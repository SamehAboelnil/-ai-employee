-- Foundation M0 core schema
-- office_id isolation; no vertical domain tables

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS offices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  policy_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject text NOT NULL UNIQUE,
  email text NOT NULL,
  name text NOT NULL
);

CREATE TABLE IF NOT EXISTS office_memberships (
  office_id uuid NOT NULL REFERENCES offices(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL,
  PRIMARY KEY (office_id, user_id)
);

CREATE TABLE IF NOT EXISTS platform_roles (
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL,
  PRIMARY KEY (user_id, role)
);

CREATE TABLE IF NOT EXISTS employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id),
  name text NOT NULL,
  avatar_url text,
  job_scope_text text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS channel_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id),
  type text NOT NULL,
  provider text NOT NULL,
  external_id text,
  secrets_ref text,
  status text NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS knowledge_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id),
  type text NOT NULL,
  config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  last_sync_at timestamptz,
  last_error text
);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES knowledge_sources(id),
  office_id uuid NOT NULL REFERENCES offices(id),
  external_key text NOT NULL,
  title text NOT NULL,
  url text,
  revision text,
  mirrored_s3 text
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES knowledge_documents(id),
  office_id uuid NOT NULL REFERENCES offices(id),
  ordinal integer NOT NULL,
  text text NOT NULL,
  anchor text,
  embedding vector(384),
  synced_at timestamptz
);

CREATE INDEX IF NOT EXISTS knowledge_chunks_office_idx ON knowledge_chunks(office_id);

CREATE TABLE IF NOT EXISTS cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id),
  channel text NOT NULL,
  customer_ref text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  taken_over_by text,
  taken_over_at timestamptz,
  disclosure_shown_at timestamptz,
  meta_json jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES cases(id),
  office_id uuid NOT NULL REFERENCES offices(id),
  direction text NOT NULL,
  channel text NOT NULL,
  provider text,
  provider_message_id text,
  body_s3_or_text text NOT NULL,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Dedupe key: (office_id, provider, provider_message_id) NULLS DISTINCT semantics
CREATE UNIQUE INDEX IF NOT EXISTS messages_dedupe_idx
  ON messages (office_id, provider, provider_message_id)
  NULLS NOT DISTINCT;

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id),
  case_id uuid,
  actor text NOT NULL,
  type text NOT NULL,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_office_case_idx ON audit_events(office_id, case_id);

CREATE TABLE IF NOT EXISTS activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id),
  case_id uuid NOT NULL,
  turn_id uuid NOT NULL,
  type text NOT NULL,
  status_line text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS activity_events_case_idx ON activity_events(office_id, case_id, turn_id);

CREATE TABLE IF NOT EXISTS outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id),
  type text NOT NULL,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS outbox_idempotency_idx ON outbox(office_id, idempotency_key);

CREATE TABLE IF NOT EXISTS internal_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id),
  case_id uuid,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cost_meters (
  office_id uuid NOT NULL REFERENCES offices(id),
  day date NOT NULL,
  llm_tokens integer NOT NULL DEFAULT 0,
  sms_segments integer NOT NULL DEFAULT 0,
  embed_tokens integer NOT NULL DEFAULT 0,
  PRIMARY KEY (office_id, day)
);

-- Append-only guard for audit_events (block UPDATE/DELETE via trigger)
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_events_no_update ON audit_events;
CREATE TRIGGER audit_events_no_update
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();
