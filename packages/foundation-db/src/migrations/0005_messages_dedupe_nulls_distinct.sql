-- Build spec: UNIQUE(office_id, provider, provider_message_id) NULLS DISTINCT
-- 0001 used NULLS NOT DISTINCT, which blocked multiple portal rows with null provider ids.
DROP INDEX IF EXISTS messages_dedupe_idx;

CREATE UNIQUE INDEX IF NOT EXISTS messages_dedupe_idx
  ON messages (office_id, provider, provider_message_id)
  NULLS DISTINCT;
