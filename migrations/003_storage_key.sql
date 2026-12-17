-- Additive and safe in both storage modes: where an image object lives when STORAGE_MODE=bucket.
ALTER TABLE imaging_records ADD COLUMN IF NOT EXISTS storage_key TEXT;
CREATE INDEX IF NOT EXISTS idx_imaging_storage_key ON imaging_records(storage_key) WHERE storage_key IS NOT NULL;
