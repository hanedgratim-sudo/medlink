-- Idempotent: safe whether or not earlier manual changes were applied.
ALTER TABLE users ADD COLUMN IF NOT EXISTS license_number TEXT, ADD COLUMN IF NOT EXISTS license_status TEXT DEFAULT 'n/a', ADD COLUMN IF NOT EXISTS license_expiry DATE, ADD COLUMN IF NOT EXISTS specialty TEXT, ADD COLUMN IF NOT EXISTS verified_by INT, ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
UPDATE users SET license_status='verified', license_expiry=CURRENT_DATE+730, license_number=COALESCE(license_number,'DEMO-'||id)
 WHERE license_status='n/a' AND role_id IN (SELECT id FROM roles WHERE name IN ('doctor','nurse'));
ALTER TABLE imaging_records ALTER COLUMN file_url DROP NOT NULL;
ALTER TABLE imaging_records ADD COLUMN IF NOT EXISTS file_name TEXT, ADD COLUMN IF NOT EXISTS mime_type TEXT, ADD COLUMN IF NOT EXISTS file_data BYTEA;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS prev_hash TEXT, ADD COLUMN IF NOT EXISTS row_hash TEXT;
CREATE TABLE IF NOT EXISTS emergency_reviews(audit_id BIGINT PRIMARY KEY REFERENCES audit_logs(id), reviewer_id INT REFERENCES users(id), outcome TEXT NOT NULL, note TEXT, reviewed_at TIMESTAMPTZ DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_audit_emergency ON audit_logs(emergency) WHERE emergency;
CREATE INDEX IF NOT EXISTS idx_visits_open ON patient_visits(patient_id,center_id) WHERE status='open';
-- The audit log becomes append-only at database level.
CREATE OR REPLACE FUNCTION audit_immutable() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS audit_no_change ON audit_logs;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_immutable();
