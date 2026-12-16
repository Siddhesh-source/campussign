-- Phase 1 trust controls: staff designations must be verified before routing.
ALTER TABLE users ADD COLUMN designation_status TEXT NOT NULL DEFAULT 'verified'; -- verified | pending_verification | rejected
CREATE INDEX IF NOT EXISTS users_designation_status ON users (designation_status, department_id);
