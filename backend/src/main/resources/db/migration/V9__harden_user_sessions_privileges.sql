-- Hardens table privileges on user_sessions against V1 DEFAULT PRIVILEGES inheritance.
-- V1 executed ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clarity_app,
-- so V8's column-level GRANT UPDATE (revoked_at) did not revoke table-level UPDATE on other columns
-- (such as token_hash, user_id, tenant_id, expires_at).
-- Revoking table-level UPDATE and DELETE before re-granting UPDATE (revoked_at) enforces least privilege.

REVOKE UPDATE, DELETE ON user_sessions FROM clarity_app;
GRANT SELECT, INSERT, UPDATE (revoked_at) ON user_sessions TO clarity_app;
