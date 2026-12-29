-- Schema-specific revocations cannot remove PostgreSQL's implicit global PUBLIC
-- EXECUTE grant. Cover future routines created by our migration role only.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
