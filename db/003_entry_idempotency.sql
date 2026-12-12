-- Additive, idempotent: allows safe retries of POST /api/entries without duplicating sets.
ALTER TABLE entries
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS entries_idempotency_key_idx
  ON entries (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
