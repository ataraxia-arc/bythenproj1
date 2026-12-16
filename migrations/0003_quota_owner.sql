-- An expired holder must never release a replacement investigation's lease.
ALTER TABLE bythen_upstream_quota ADD COLUMN IF NOT EXISTS lease_owner uuid;
