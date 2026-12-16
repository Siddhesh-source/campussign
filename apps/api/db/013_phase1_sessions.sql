-- Phase 1 session control: incrementing this value invalidates existing JWTs.
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;
