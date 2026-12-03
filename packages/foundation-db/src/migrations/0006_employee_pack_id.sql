-- Optional vertical pack selected at hire (nullable = Foundation handbook-only).
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS pack_id text;
