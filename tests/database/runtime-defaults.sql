BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(13);

-- Exercise the effective defaults of the migration owner, including global grants.
CREATE TABLE public.future_table_fixture (id integer);
CREATE SEQUENCE public.future_sequence_fixture;
CREATE FUNCTION public.future_rpc_fixture() RETURNS boolean LANGUAGE sql AS 'SELECT true';
CREATE TEMP TABLE runtime_roles AS
    SELECT unnest(ARRAY['anon','authenticated','service_role']) AS role_name;

SELECT ok(NOT EXISTS (
    SELECT FROM runtime_roles WHERE has_table_privilege(role_name,'public.future_table_fixture',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
), 'future tables require explicit runtime grants');
SELECT ok(NOT EXISTS (
    SELECT FROM runtime_roles WHERE has_sequence_privilege(role_name,'public.future_sequence_fixture',
        'SELECT,UPDATE,USAGE')
), 'future sequences require explicit runtime grants');
SELECT ok(NOT EXISTS (
    SELECT FROM runtime_roles WHERE has_function_privilege(role_name,'public.future_rpc_fixture()','EXECUTE')
), 'future functions require explicit runtime grants');

-- The table owner has TRUNCATE privilege, so this tests the guard independently of grants.
SELECT throws_ok('TRUNCATE public.vault_updates, public.vault_update_ranges','P0001','vault_updates is append-only',
    'statement trigger rejects owner truncation even on an empty log');

SELECT ok(has_function_privilege('postgres','public.cleanup_expired_invites()','EXECUTE')
    AND NOT EXISTS (
        SELECT FROM runtime_roles WHERE has_function_privilege(role_name,'public.cleanup_expired_invites()','EXECUTE')
    ), 'expired invitation cleanup remains administrative');

SELECT ok(NOT EXISTS (
    SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','v','m','p','f')
        AND (has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR has_any_column_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
), 'service role cannot access any public table or view directly');
SELECT ok(NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
        AND p.proname IN ('read_user_identity','register_user_identity','read_passkey_credentials','read_passkey_for_authentication')
        AND (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE'))
), 'browser roles cannot call backend identity or passkey functions');

SET LOCAL ROLE service_role;
CREATE TEMP TABLE registered AS SELECT * FROM public.register_user_identity(repeat('9',64));
CREATE TEMP TABLE retried AS SELECT * FROM public.register_user_identity(repeat('9',64));
RESET ROLE;
SELECT ok(NOT has_function_privilege('service_role','public.read_user_identity(text)','EXECUTE'),
    'internal registration helper stays private');
CREATE TEMP TABLE own_identity AS SELECT * FROM public.read_user_identity(repeat('9',64));
CREATE TEMP TABLE other_identity AS SELECT * FROM public.read_user_identity(repeat('8',64));
SELECT ok((SELECT is_new AND updated_at IS NOT NULL FROM registered),'server registers identity');
SELECT ok((SELECT NOT is_new FROM retried),'registration is idempotent');
SELECT is((SELECT updated_at FROM own_identity),(SELECT updated_at FROM registered),'exact identity lookup');
SELECT is_empty('SELECT FROM other_identity','no unrelated identity returned');
SELECT ok(NOT EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
    AND p.proname='read_passkey_credentials' AND 'wrapped_secret'=ANY(p.proargnames)),
    'passkey listing excludes the wrapped secret');
SELECT * FROM finish();
ROLLBACK;
