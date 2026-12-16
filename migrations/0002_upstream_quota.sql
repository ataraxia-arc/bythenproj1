-- Operational Centaur request counters. No user id and no personal data.
CREATE TABLE IF NOT EXISTS bythen_upstream_quota (
  bucket text PRIMARY KEY,
  stamps jsonb NOT NULL DEFAULT '[]'::jsonb,
  inflight integer NOT NULL DEFAULT 0,
  inflight_until bigint NOT NULL DEFAULT 0
);
