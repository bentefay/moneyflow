BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(17);

SELECT ok(NOT EXISTS (
    SELECT FROM (VALUES ('anon'),('authenticated'),('service_role')) AS r(role_name)
    CROSS JOIN (VALUES ('public.vaults'),('public.vault_memberships'),('public.vault_ops'),('public.vault_updates')) AS t(table_name)
    WHERE has_table_privilege(role_name,table_name,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        OR has_any_column_privilege(role_name,table_name,'INSERT,UPDATE,REFERENCES')
), 'runtime roles have no direct vault, membership, op or compatibility view mutations');
SELECT ok(NOT has_any_column_privilege('service_role','public.vault_updates','SELECT'),
    'server no longer uses the compatibility view');
SELECT ok(NOT EXISTS (
    SELECT FROM (VALUES ('anon'),('authenticated')) AS r(role_name)
    WHERE has_function_privilege(role_name,'public.leave_vault(uuid,text)','EXECUTE')
        OR has_function_privilege(role_name,'public.append_vault_ops(uuid,text,jsonb,integer,uuid)','EXECUTE')
), 'browser roles cannot leave or append directly');

CREATE TEMP TABLE fixture AS SELECT n, public.create_vault_for_owner(
    repeat('1',64),'d3JhcHBlZA==','cHVibGlj') AS id FROM generate_series(1,2) n;
GRANT SELECT ON fixture TO service_role;
INSERT INTO public.vault_memberships(vault_id,pubkey_hash,encrypted_vault_key,role,enc_public_key)
    SELECT id, repeat('2',64),'d3JhcHBlZA==','member','cHVibGlj' FROM fixture;

-- Execute under the runtime role while keeping pgTAP itself under the test owner.
CREATE FUNCTION pg_temp.as_service(statement text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    SET LOCAL ROLE service_role;
    EXECUTE statement;
    RESET ROLE;
END;
$$;
SELECT throws_ok($$SELECT pg_temp.as_service('INSERT INTO public.vault_ops DEFAULT VALUES')$$,
    '42501','permission denied for table vault_ops','direct op insert denied');
SELECT throws_ok($$SELECT pg_temp.as_service('UPDATE public.vault_ops SET id=id')$$,
    '42501','permission denied for table vault_ops','direct op update denied');
SELECT throws_ok($$SELECT pg_temp.as_service('DELETE FROM public.vault_ops')$$,
    '42501','permission denied for table vault_ops','direct op delete denied');
SELECT throws_ok($$SELECT pg_temp.as_service('TRUNCATE public.vault_ops')$$,
    '42501','permission denied for table vault_ops','direct op truncate denied');
SELECT throws_ok($$SELECT pg_temp.as_service('DELETE FROM public.vault_memberships')$$,
    '42501','permission denied for table vault_memberships','direct membership delete denied');

SET LOCAL ROLE service_role;
CREATE TEMP TABLE appended AS SELECT * FROM public.append_vault_ops(
    (SELECT id FROM fixture WHERE n=1),repeat('2',64),
    '[{"id":"30000000-0000-4000-8000-000000000001","encrypted_data":"bWVtYmVyLW9w","version_vector":"e30="}]');
CREATE TEMP TABLE delegated AS SELECT * FROM public.create_session_delegation(
    repeat('2',64),(SELECT id FROM fixture WHERE n=1),repeat('4',64),'d3JhcHBlZA==');
CREATE TEMP TABLE granted AS SELECT * FROM public.rotate_realtime_grant(
    repeat('2',64),(SELECT id FROM fixture WHERE n=1),'sync','00000000-0000-0000-0000-000000000000',60);
CREATE TEMP TABLE departures AS SELECT
    public.leave_vault((SELECT id FROM fixture WHERE n=1),repeat('1',64)) AS owner,
    public.leave_vault((SELECT id FROM fixture WHERE n=1),repeat('3',64)) AS outsider;
ALTER TABLE departures ADD COLUMN member boolean;
UPDATE departures SET member=public.leave_vault((SELECT id FROM fixture WHERE n=1),repeat('2',64));
RESET ROLE;
SELECT is((SELECT count(*) FROM appended),1::bigint,'service can append for an active member via RPC');
SELECT ok((SELECT NOT owner AND NOT outsider AND member FROM departures),'only member can leave');
SELECT is((SELECT count(*) FROM public.vault_memberships WHERE role='owner'),2::bigint,'both owners remain');
SELECT is((SELECT vault_id FROM public.vault_memberships WHERE role='member'),
    (SELECT id FROM fixture WHERE n=2),'membership in other vault is unaffected');
SELECT ok(EXISTS (SELECT FROM delegated) AND NOT EXISTS (SELECT FROM public.session_delegations),
    'leaving revokes delegation');
SELECT ok(EXISTS (SELECT FROM granted) AND NOT EXISTS (SELECT FROM public.realtime_grants),
    'leaving revokes realtime grant');
SELECT throws_ok($$SELECT pg_temp.as_service($q$SELECT public.append_vault_ops(
    (SELECT id FROM fixture WHERE n=1),repeat('2',64),'[]')$q$)$$,
    '42501','vault access denied','service cannot append for a former member');
SELECT is((SELECT count(*) FROM public.vault_ops),1::bigint,'leaving preserves operations');
SELECT ok(NOT public.leave_vault((SELECT id FROM fixture WHERE n=1),repeat('2',64)),
    'repeated departure refuses an absent member');
SELECT * FROM finish();
ROLLBACK;
