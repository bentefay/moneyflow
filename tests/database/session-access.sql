BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(46);

CREATE FUNCTION public.future_rpc_fixture() RETURNS boolean LANGUAGE sql AS 'SELECT true';
SELECT ok(NOT has_function_privilege('anon','public.future_rpc_fixture()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated','public.future_rpc_fixture()', 'EXECUTE'),
    'new routines do not inherit PUBLIC execution');
SELECT ok(NOT EXISTS (
    SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND
        (proname LIKE '%delegat%' OR proname IN ('save_vault_snapshot','remove_vault_member','invalidate_membership_sessions'))
        AND (has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE'))
), 'browser roles cannot invoke privileged routines');
SELECT ok(NOT has_table_privilege('authenticated','public.session_delegations','SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('anon','public.session_delegations','SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('service_role','public.session_delegations','SELECT,INSERT,UPDATE,DELETE'),
    'delegation table is RPC only');
SELECT ok(NOT has_table_privilege('service_role','public.vault_snapshots','INSERT,UPDATE'),
    'server writes snapshots through the checked RPC');

CREATE TEMP TABLE fixture AS SELECT public.create_vault_for_owner(repeat('1',64),'d3JhcHBlZA==','cHVibGlj') AS id;
INSERT INTO public.vault_memberships(vault_id,pubkey_hash,encrypted_vault_key,role,enc_public_key)
    SELECT id, repeat('2',64),'d3JhcHBlZA==','member','cHVibGlj' FROM fixture;
SELECT is_empty($$SELECT * FROM public.create_session_delegation(repeat('3',64),(SELECT id FROM fixture), repeat('4',64),'d3JhcHBlZA==')$$,
    'outsider cannot delegate');
CREATE TEMP TABLE first_session AS SELECT * FROM public.create_session_delegation(
    repeat('2',64),(SELECT id FROM fixture),repeat('4',64),'d3JhcHBlZA==');
SELECT ok((SELECT expires_at BETWEEN clock_timestamp() + interval '11 hours' AND clock_timestamp() + interval '12 hours' FROM first_session),
    'server enforces the session lifetime');
SELECT is((SELECT pubkey_hash FROM public.resolve_session_delegation((SELECT delegation_id FROM first_session),repeat('4',64))),
    repeat('2',64), 'session key resolves to member');
SELECT is_empty($$SELECT * FROM public.resolve_session_delegation((SELECT delegation_id FROM first_session),repeat('5',64))$$,
    'different signing key cannot use session');
SELECT ok(public.save_vault_snapshot((SELECT id FROM fixture),repeat('2',64),'aHMwMTUtZW5jcnlwdGVkLXNuYXBzaG90','AQEC',1,'clock','{"1":1}',
    (SELECT delegation_id FROM first_session)) IS NOT NULL, 'member with delegated authority can save');
SELECT ok(public.save_vault_snapshot((SELECT id FROM fixture),repeat('3',64),'aHMwMTUtZW5jcnlwdGVkLXNuYXBzaG90','AQEC',1,'clock','{"1":1}') IS NULL,
    'outsider cannot save');
UPDATE public.session_delegations SET expires_at = clock_timestamp() + interval '30 seconds';
CREATE TEMP TABLE realtime AS SELECT * FROM public.rotate_delegated_realtime_grant(
    (SELECT delegation_id FROM first_session), repeat('2',64), (SELECT id FROM fixture), 'sync',
    '00000000-0000-0000-0000-000000000000', 60);
SELECT is((SELECT expires_at FROM realtime), (SELECT expires_at FROM public.session_delegations),'child grant capped by session expiration');
SELECT set_config('request.jwt.claims', jsonb_build_object(
    'jti',(SELECT grant_id FROM realtime),'role','authenticated','vault_id',(SELECT id FROM fixture),
    'realtime_table','vault_updates','realtime_purpose','sync','realtime_topic','vault:'||(SELECT id FROM fixture)::text||':sync',
    'vault_role','member')::text,true);
SELECT ok(public.realtime_topic_allowed('vault:'||(SELECT id FROM fixture)::text||':sync','broadcast'),'sync retains channel handshake');
SELECT ok(NOT public.realtime_topic_send_allowed('vault:'||(SELECT id FROM fixture)::text||':sync','broadcast'),'sync cannot send broadcast');
SELECT ok(NOT public.revoke_session_delegation((SELECT delegation_id FROM first_session), repeat('1',64)), 'different principal cannot revoke session');
SELECT ok(public.revoke_session_delegation((SELECT delegation_id FROM first_session), repeat('2',64)), 'principal can revoke session');
SELECT ok(NOT public.realtime_grant_allows((SELECT id FROM fixture),'sync'), 'revoked delegation loses realtime');
SELECT ok(public.save_vault_snapshot((SELECT id FROM fixture),repeat('2',64),'aHMwMTUtZW5jcnlwdGVkLXNuYXBzaG90','AQEC',1,'clock','{"1":1}',
    (SELECT delegation_id FROM first_session)) IS NULL, 'revoked delegation cannot save');

CREATE TEMP TABLE second_session AS SELECT * FROM public.create_session_delegation(
    repeat('2',64),(SELECT id FROM fixture),repeat('5',64),'d3JhcHBlZA==');
UPDATE public.session_delegations SET expires_at = clock_timestamp() - interval '1 second';
SELECT is_empty($$SELECT * FROM public.resolve_session_delegation((SELECT delegation_id FROM second_session),repeat('5',64))$$, 'expiry denies requests');
SELECT throws_ok($$SELECT * FROM public.remove_vault_member((SELECT id FROM fixture),repeat('2',64),repeat('1',64),1,'d3JhcHBlZA==','[]')$$,
    '42501','vault access denied','member cannot remove owner');
SELECT * FROM public.create_session_delegation(repeat('2',64),(SELECT id FROM fixture),repeat('6',64),'d3JhcHBlZA==');
UPDATE public.vault_memberships SET encrypted_vault_key='d3JhcHBlZDI=' WHERE vault_id=(SELECT id FROM fixture);
SELECT is_empty('SELECT * FROM public.session_delegations','rekey invalidates delegation');
SELECT * FROM public.create_session_delegation(repeat('2',64),(SELECT id FROM fixture),repeat('7',64),'d3JhcHBlZA==');
SELECT * FROM public.rotate_realtime_grant(repeat('2',64),(SELECT id FROM fixture),'sync','00000000-0000-0000-0000-000000000000',60);
SELECT * FROM public.create_session_delegation(repeat('1',64),(SELECT id FROM fixture),repeat('8',64),'d3JhcHBlZA==');
SELECT * FROM public.create_vault_invite((SELECT id FROM fixture),repeat('1',64),repeat('A',44),repeat('B',44),'d3JhcHBlZA==','member',24,false,1);
SELECT is((SELECT count(*) FROM public.vault_invites),1::bigint,'one pending invitation before rotation');
SELECT throws_ok($$SELECT public.remove_vault_member((SELECT id FROM fixture),repeat('1',64),repeat('2',64),1,'d3JhcHBlZA==','[]')$$,
    'PT409','vault roster changed','partial rekey aborts the whole transaction');
SELECT is((SELECT count(*) FROM public.vault_memberships),2::bigint,'failed rotation preserves membership');
SELECT is(public.remove_vault_member((SELECT id FROM fixture),repeat('1',64),repeat('2',64),1,'d3JhcHBlZA==',
    jsonb_build_array(jsonb_build_object('pubkey_hash',repeat('1',64),'encrypted_vault_key','bmV3'))),
    2,'owner removes member and advances key version');
SELECT is((SELECT key_history FROM public.vaults WHERE id=(SELECT id FROM fixture)),
    '[{"version":2,"encryptedPreviousVaultKey":"d3JhcHBlZA=="}]'::jsonb,'encrypted history retained');
SELECT is_empty('SELECT * FROM public.vault_invites','old invitations destroyed');
SELECT is_empty('SELECT * FROM public.session_delegations','all delegated sessions destroyed');
SELECT is_empty('SELECT * FROM public.realtime_grants','removal destroys independent grants before any rejoin');
SELECT throws_ok($$SELECT public.save_vault_snapshot((SELECT id FROM fixture),repeat('1',64),'d3JhcHBlZA==','AQEC',1,'clock','{"1":1}')$$,
    'PT409','vault key changed','old snapshot blocked');
SELECT throws_ok($$SELECT public.append_vault_ops((SELECT id FROM fixture),repeat('1',64),'[]')$$,
    'PT409','vault key changed','old ops blocked');
SELECT throws_ok($$SELECT public.create_session_delegation(repeat('1',64),(SELECT id FROM fixture),repeat('7',64),'d3JhcHBlZA==')$$,
    'PT409','vault key changed','stale delegation blocked');
SELECT ok(public.save_vault_snapshot((SELECT id FROM fixture),repeat('1',64),'d3JhcHBlZA==','AQEC',1,'clock','{"1":1}',NULL,2) IS NOT NULL,
    'new snapshot permitted');
SELECT ok(public.save_vault_snapshot((SELECT id FROM fixture),repeat('2',64),'d3JhcHBlZA==','AQEC',1,'clock','{"1":1}',NULL,2) IS NULL,
    'removed member blocked');

SELECT ok(to_regprocedure('public.create_session_delegation(text,uuid,text,text,integer)') IS NULL,
    'default arguments replace the old signature without an ambiguous overload');
GRANT SELECT ON fixture TO service_role;
SET LOCAL ROLE service_role;
CREATE TEMP TABLE durations AS
    SELECT hours, d.* FROM (VALUES (12),(24),(168),(720),(0)) AS choices(hours)
    CROSS JOIN LATERAL public.create_session_delegation(
        repeat('1',64),(SELECT id FROM fixture),repeat('9',64),'d3JhcHBlZA==',2,hours) d;
RESET ROLE;
SELECT ok((SELECT count(*)=4 AND bool_and(expires_at BETWEEN
    statement_timestamp() + make_interval(hours => hours) - interval '1 minute'
    AND clock_timestamp() + make_interval(hours => hours)) FROM durations WHERE hours>0),
    'all finite choices are issued for the requested number of hours');
SELECT is((SELECT expires_at FROM durations WHERE hours=0),'infinity'::timestamptz,
    'until lock has no time-based expiry');
SELECT ok((SELECT isfinite(expires_at) FROM public.rotate_delegated_realtime_grant(
    (SELECT delegation_id FROM durations WHERE hours=0), repeat('1',64), (SELECT id FROM fixture),
    'sync','00000000-0000-0000-0000-000000000000',60)),
    'until lock still creates short-lived realtime grants');
SELECT ok(public.revoke_session_delegation((SELECT delegation_id FROM durations WHERE hours=0),repeat('1',64)),
    'until lock can be revoked');
SELECT is_empty($$SELECT FROM public.resolve_session_delegation(
    (SELECT delegation_id FROM durations WHERE hours=0),repeat('9',64))$$,
    'revoked until-lock delegation no longer resolves');
SELECT throws_ok($$SELECT public.create_session_delegation(
    repeat('1',64),(SELECT id FROM fixture),repeat('9',64),'d3JhcHBlZA==',2,NULL)$$,
    '22023','invalid session duration','explicit null rejected');
SELECT throws_ok($$SELECT public.create_session_delegation(
    repeat('1',64),(SELECT id FROM fixture),repeat('9',64),'d3JhcHBlZA==',2,13)$$,
    '22023','invalid session duration','unlisted duration rejected');
SELECT throws_ok($$SELECT public.create_session_delegation(
    repeat('1',64),(SELECT id FROM fixture),repeat('9',64),'d3JhcHBlZA==',2,-1)$$,
    '22023','invalid session duration','negative duration rejected');
SELECT ok(to_regprocedure('public.create_session_delegation(text,uuid,text,text,integer,integer)') IS NULL,
    'only the deadline-aware session issuer remains');
SELECT is((SELECT expires_at FROM public.create_session_delegation(
    repeat('1',64),(SELECT id FROM fixture),repeat('9',64),'d3JhcHBlZA==',2,720,now()+interval '3 days')),
    now()+interval '3 days','a vault switch cannot renew the original full unlock');
SELECT ok((SELECT expires_at <= clock_timestamp()+interval '12 hours' FROM public.create_session_delegation(
    repeat('1',64),(SELECT id FROM fixture),repeat('9',64),'d3JhcHBlZA==',2,12,now()+interval '30 days')),
    'a client clock cannot extend the server lifetime');
SELECT throws_ok($$SELECT public.create_session_delegation(
    repeat('1',64),(SELECT id FROM fixture),repeat('9',64),'d3JhcHBlZA==',2,720,now()-interval '1 second')$$,
    '22023','session deadline elapsed','refuse a grant after the full unlock deadline');
SELECT * FROM finish();
ROLLBACK;
