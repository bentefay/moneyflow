BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(17);

SELECT hasnt_function('public', 'accept_vault_invite', ARRAY['text', 'text', 'text', 'text']);
SELECT ok(NOT EXISTS (
    SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE '%vault_invite'
      AND (has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE'))
), 'browser roles cannot execute the invitation routines');
SELECT ok(NOT has_table_privilege('service_role', 'public.vault_invites', 'INSERT,DELETE,UPDATE'),
    'invite changes go through permission checked routines');

CREATE TEMP TABLE fixture AS SELECT public.create_vault_for_owner(repeat('1',64),'d3JhcHBlZA==','cHVibGlj') AS id;
SELECT is_empty($$SELECT * FROM public.create_vault_invite((SELECT id FROM fixture),repeat('2',64),'first',repeat('a',44),'d3JhcHBlZA==','member',48,false,1)$$,
    'nonmember cannot mint an invitation');
SELECT is_empty($$SELECT * FROM public.create_vault_invite((SELECT id FROM fixture),repeat('1',64),'first',repeat('a',44),'d3JhcHBlZA==','owner',48,false,1)$$,
    'owner invitation requires affirmative confirmation');
SELECT is_empty($$SELECT * FROM public.create_vault_invite((SELECT id FROM fixture),repeat('1',64),'first',repeat('a',44),'d3JhcHBlZA==','member',48,false,2)$$,
    'stale vault key cannot issue a link');
CREATE TEMP TABLE invites AS SELECT * FROM public.create_vault_invite(
    (SELECT id FROM fixture),repeat('1',64),'first',repeat('a',44),'d3JhcHBlZA==','owner',48,true,1);
SELECT is((SELECT role FROM public.lookup_vault_invite('first')), 'owner', 'confirmed owner role');
SELECT is_empty($$SELECT * FROM public.accept_vault_invite((SELECT id FROM invites),(SELECT id FROM fixture),
    'owner','first',repeat('b',44),repeat('2',64),'d3JhcHBlZA==','cHVibGlj')$$, 'wrong proof key rejected');
SELECT is_empty($$SELECT * FROM public.accept_vault_invite((SELECT id FROM invites),(SELECT id FROM fixture),
    'member','first',repeat('a',44),repeat('2',64),'d3JhcHBlZA==','cHVibGlj')$$, 'changed role rejected');
SELECT is((SELECT role FROM public.accept_vault_invite((SELECT id FROM invites),(SELECT id FROM fixture),
    'owner','first',repeat('a',44),repeat('2',64),'d3JhcHBlZA==','cHVibGlj')), 'owner','one acceptance allowed');
SELECT is_empty($$SELECT * FROM public.accept_vault_invite((SELECT id FROM invites),(SELECT id FROM fixture),
    'owner','first',repeat('a',44),repeat('3',64),'d3JhcHBlZA==','cHVibGlj')$$, 'replay rejected');
CREATE TEMP TABLE pending AS SELECT * FROM public.create_vault_invite(
    (SELECT id FROM fixture),repeat('1',64),'second',repeat('c',44),'d3JhcHBlZA==','member',48,false,1);
SELECT ok(NOT public.revoke_vault_invite((SELECT id FROM pending),repeat('3',64)), 'outsider cannot revoke');
UPDATE public.vault_invites SET expires_at = clock_timestamp() - interval '1 minute';
SELECT is_empty($$SELECT * FROM public.lookup_vault_invite('second')$$, 'expired link cannot be looked up');
SELECT is_empty($$SELECT * FROM public.accept_vault_invite((SELECT id FROM pending),(SELECT id FROM fixture),
    'member','second',repeat('c',44),repeat('3',64),'d3JhcHBlZA==','cHVibGlj')$$, 'expired acceptance rejected');
UPDATE public.vault_invites SET expires_at = clock_timestamp() + interval '1 minute';
SELECT ok(public.revoke_vault_invite((SELECT id FROM pending),repeat('1',64)), 'owner cancellation');
SELECT is_empty($$SELECT * FROM public.accept_vault_invite((SELECT id FROM pending),(SELECT id FROM fixture),
    'member','second',repeat('c',44),repeat('3',64),'d3JhcHBlZA==','cHVibGlj')$$, 'canceled acceptance rejected');
INSERT INTO public.vault_invites(vault_id,created_by,invite_pubkey,encrypted_vault_key,role,expires_at)
    SELECT id, repeat('1',64), 'unsigned','d3JhcHBlZA==','member',clock_timestamp() + interval '1 hour' FROM fixture;
SELECT is_empty($$SELECT * FROM public.lookup_vault_invite('unsigned')$$, 'links without a proof key require reissue');
SELECT * FROM finish();
ROLLBACK;
