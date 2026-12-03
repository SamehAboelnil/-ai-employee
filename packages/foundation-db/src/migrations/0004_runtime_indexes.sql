-- Case reuse lookup + outbox worker poll (tables already created in 0001)
CREATE INDEX IF NOT EXISTS cases_office_customer_channel_idx
  ON cases (office_id, customer_ref, channel);

CREATE INDEX IF NOT EXISTS cases_office_id_idx
  ON cases (office_id);

CREATE INDEX IF NOT EXISTS outbox_pending_poll_idx
  ON outbox (status, next_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS messages_case_idx
  ON messages (office_id, case_id, created_at);

CREATE INDEX IF NOT EXISTS employees_office_idx
  ON employees (office_id);

CREATE UNIQUE INDEX IF NOT EXISTS channel_bindings_office_type_uidx
  ON channel_bindings (office_id, type);
