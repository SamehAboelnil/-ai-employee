-- TrustPlane M0: rough message counters alongside token/SMS meters.
ALTER TABLE cost_meters
  ADD COLUMN IF NOT EXISTS messages integer NOT NULL DEFAULT 0;
