BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(33);

SELECT ok(NOT EXISTS (
    SELECT FROM (VALUES ('anon'),('authenticated'),('service_role')) AS r(role_name)
    CROSS JOIN (VALUES ('public.vaults'),('public.vault_memberships'),('public.vault_updates')) AS t(table_name)
    WHERE has_table_privilege(role_name,table_name,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        OR has_any_column_privilege(role_name,table_name,'INSERT,UPDATE,REFERENCES')
), 'runtime roles have no direct vault, membership or op mutations');
SELECT has_table('public','vault_updates','encrypted updates use a table, not the former compatibility view');
SELECT ok(to_regprocedure('public.route_legacy_vault_update()') IS NULL, 'legacy update trigger function removed');
SELECT hasnt_column('public','vault_updates','version_vector','operation log stores no version vectors');
SELECT ok(to_regprocedure('public.create_vault_with_genesis(text,text,text,uuid,text,text,jsonb)') IS NULL,
    'genesis no longer accepts operation version vectors');
SELECT ok(NOT EXISTS (
    SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='read_missing_ops'
        AND 'version_vector'=ANY(proargnames)
), 'sync reads omit operation version vectors');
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

INSERT INTO public.vault_invites(vault_id, invite_pubkey, redemption_pubkey, encrypted_vault_key, role, created_by, expires_at)
    SELECT id,'fixture','fixture','fixture','member',repeat('1',64),now()+interval '1 day' FROM fixture WHERE n=1;
SELECT ok(NOT EXISTS (
    SELECT FROM (VALUES ('vaults'),('vault_memberships'),('vault_invites'),('vault_updates'),
        ('vault_snapshots'),('vault_snapshot_versions')) AS t(name)
    WHERE has_any_column_privilege('service_role','public.'||name,'SELECT')
), 'no direct service reads of vault data or metadata');
SELECT ok(NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('read_missing_ops','read_sync_totals','read_sync_snapshot','read_vault_invites','read_vault_members','read_vault_memberships')
    AND (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')
        OR NOT has_function_privilege('service_role',p.oid,'EXECUTE'))
), 'only backend may call scoped read functions among runtime roles');

-- Execute under the runtime role while keeping pgTAP itself under the test owner.
CREATE FUNCTION pg_temp.as_service(statement text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    SET LOCAL ROLE service_role;
    EXECUTE statement;
    RESET ROLE;
END;
$$;
SELECT throws_ok($$SELECT pg_temp.as_service('INSERT INTO public.vault_updates DEFAULT VALUES')$$,
    '42501','permission denied for table vault_updates','direct op insert denied');
SELECT throws_ok($$SELECT pg_temp.as_service('UPDATE public.vault_updates SET id=id')$$,
    '42501','permission denied for table vault_updates','direct op update denied');
SELECT throws_ok($$SELECT pg_temp.as_service('DELETE FROM public.vault_updates')$$,
    '42501','permission denied for table vault_updates','direct op delete denied');
SELECT throws_ok($$SELECT pg_temp.as_service('TRUNCATE public.vault_updates')$$,
    '42501','permission denied for table vault_updates','direct op truncate denied');
SELECT throws_ok($$SELECT pg_temp.as_service('DELETE FROM public.vault_memberships')$$,
    '42501','permission denied for table vault_memberships','direct membership delete denied');

SET LOCAL ROLE service_role;
CREATE TEMP TABLE appended AS SELECT * FROM public.append_vault_ops(
    (SELECT id FROM fixture WHERE n=1),repeat('2',64),
    '[{"id":"30000000-0000-4000-8000-000000000001","encrypted_data":"bWVtYmVyLW9w","ranges":[{"peerId":"1","start":0,"end":1}]}]');
CREATE TEMP TABLE delegated AS SELECT * FROM public.create_session_delegation(
    repeat('2',64),(SELECT id FROM fixture WHERE n=1),repeat('4',64),'d3JhcHBlZA==');
CREATE TEMP TABLE granted AS SELECT * FROM public.rotate_realtime_grant(
    repeat('2',64),(SELECT id FROM fixture WHERE n=1),'sync','00000000-0000-0000-0000-000000000000',60);
CREATE TEMP TABLE scoped AS SELECT
    (SELECT count(*) FROM public.read_vault_memberships(repeat('2',64),NULL,d.delegation_id)) AS own,
    (SELECT count(*) FROM public.read_vault_memberships(repeat('2',64),b.id,d.delegation_id)) AS other,
    (SELECT count(*) FROM public.read_vault_members(repeat('2',64),a.id,d.delegation_id)) AS roster,
    (SELECT count(*) FROM public.read_vault_members(repeat('3',64),a.id)) AS stranger,
    (SELECT count(*) FROM public.read_vault_invites(repeat('1',64),a.id)) AS owner_invites,
    (SELECT count(*) FROM public.read_vault_invites(repeat('2',64),a.id)) AS member_invites,
    (SELECT op_count=1 AND byte_count=12 FROM public.read_sync_totals(
        repeat('2',64),a.id,d.delegation_id)) AS metadata,
    (SELECT encrypted_data FROM public.read_missing_ops(repeat('2',64),a.id,'{}',10,d.delegation_id)) AS payload
    FROM fixture a,fixture b,delegated d WHERE a.n=1 AND b.n=2;
RESET ROLE;
SELECT ok((SELECT own=1 AND other=0 FROM scoped),'delegation scopes list and explicit vault lookup');
SELECT ok((SELECT roster=2 AND stranger=0 FROM scoped),'only current members see roster');
SELECT ok((SELECT owner_invites=1 AND member_invites=0 FROM scoped),'only owner sees issued invites');
SELECT ok((SELECT metadata FROM scoped),'status totals count operations and encoded bytes');
SELECT is((SELECT payload FROM scoped),'bWVtYmVyLW9w','delegate receives missing payload');
SELECT throws_ok($$SELECT public.read_missing_ops(repeat('2',64),(SELECT id FROM fixture WHERE n=2),'{}',10,
    (SELECT delegation_id FROM delegated))$$,'42501','vault access denied','other vault blocked even for same principal');
SELECT throws_ok($$SELECT public.read_sync_snapshot(repeat('3',64),(SELECT id FROM fixture WHERE n=1))$$,
    '42501','vault access denied','nonmember snapshot denied');
SET LOCAL ROLE service_role;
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
SELECT is((SELECT count(*) FROM public.vault_updates),1::bigint,'leaving preserves operations');
SELECT ok(NOT public.leave_vault((SELECT id FROM fixture WHERE n=1),repeat('2',64)),
    'repeated departure refuses an absent member');
SELECT throws_ok($$SELECT public.read_missing_ops(repeat('2',64),(SELECT id FROM fixture WHERE n=1),'{}',10)$$,
    '42501','vault access denied','former member cannot resume paging');
SELECT throws_ok($$SELECT public.read_sync_snapshot(repeat('2',64),(SELECT id FROM fixture WHERE n=1),NULL,0,true)$$,
    '42501','vault access denied','former member cannot read recovery history');
SELECT is((SELECT count(*) FROM public.read_vault_memberships(repeat('2',64))),1::bigint,
    'remaining unrelated vault still readable');
SELECT * FROM finish();
ROLLBACK;
