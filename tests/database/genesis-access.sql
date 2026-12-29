BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(10);

SELECT ok(NOT has_function_privilege('anon','public.create_vault_with_genesis(text,text,text,uuid,text,text,jsonb)','EXECUTE')
    AND NOT has_function_privilege('authenticated','public.create_vault_with_genesis(text,text,text,uuid,text,text,jsonb)','EXECUTE'),
    'browser roles cannot invoke privileged creation');
SELECT ok(NOT has_function_privilege('service_role','public.create_vault_for_owner(text,text,text)','EXECUTE'),
    'service uses only the atomic creation RPC');
CREATE TEMP TABLE prior AS SELECT public.create_vault_for_owner(repeat('1',64),'d3JhcHBlZA==','cHVibGlj') AS id;
SELECT ok((SELECT genesis_op_id IS NULL FROM public.vaults WHERE id=(SELECT id FROM prior)),
    'existing vaults without known initial operations remain unmarked');

SET LOCAL ROLE service_role;
CREATE TEMP TABLE created AS SELECT public.create_vault_with_genesis(
    repeat('2',64),'d3JhcHBlZA==','cHVibGlj','30000000-0000-4000-8000-000000000001',
    'aHMwMTUtZW5jcnlwdGVkLW9w','e30=','[{"peerId":"1","start":0,"end":1}]') AS id;
RESET ROLE;
SELECT is((SELECT count(*) FROM public.vault_ops o JOIN public.vaults v
    ON v.id=o.vault_id AND v.genesis_op_id=o.id
    JOIN public.vault_memberships m ON m.vault_id=v.id AND m.pubkey_hash=o.author_pubkey_hash
    WHERE v.id=(SELECT id FROM created) AND m.role='owner' AND m.pubkey_hash=repeat('2',64)
        AND o.encrypted_data='aHMwMTUtZW5jcnlwdGVkLW9w' AND o.version_vector='e30='),
    1::bigint,'owner, wrapper and initial operation share one vault and author');
SELECT throws_ok($$SELECT public.create_vault_with_genesis(
    repeat('3',64),'d3JhcHBlZA==','cHVibGlj','30000000-0000-4000-8000-000000000001',
    'aHMwMTUtZW5jcnlwdGVkLW9w','e30=','[{"peerId":"1","start":0,"end":1}]')$$,'23505',NULL,'duplicate operation ID fails atomically');
SELECT is((SELECT count(*) FROM public.vaults),2::bigint,'failed insert leaves no extra vault');
SELECT is_empty($$SELECT FROM public.vault_memberships WHERE pubkey_hash=repeat('3',64)$$,
    'failed insert leaves no extra owner');
SELECT throws_ok($$SELECT public.create_vault_with_genesis(
    repeat('3',64),'d3JhcHBlZA==','cHVibGlj',NULL,'','','[]')$$,'22023','missing initial operation','missing data rejected');
SELECT throws_ok($$DELETE FROM public.vault_ops WHERE vault_id=(SELECT id FROM created)$$,
    'P0001','vault_ops is append-only','initial operation stays append-only');
SELECT ok(public.soft_delete_vault((SELECT id FROM created),repeat('2',64)),
    'soft deletion still succeeds without a circular foreign key');
SELECT * FROM finish();
ROLLBACK;
