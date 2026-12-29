BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(23);

SELECT ok(NOT EXISTS (
    SELECT FROM (VALUES ('anon'),('authenticated'),('service_role')) AS r(role_name)
    CROSS JOIN (VALUES ('public.vault_op_ranges'),('public.vault_op_peers')) AS t(table_name)
    WHERE has_any_column_privilege(role_name,table_name,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(role_name,table_name,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        OR has_function_privilege(role_name,'public.store_vault_ops(uuid,text,jsonb)','EXECUTE')
), 'index and internal writer have no runtime grants');
SELECT ok(NOT EXISTS (
    SELECT FROM pg_publication_tables WHERE schemaname='public' AND tablename IN ('vault_op_ranges','vault_op_peers')
), 'index metadata stays outside realtime');

CREATE TEMP TABLE fixture AS SELECT public.create_vault_with_genesis(
    repeat('1',64),'d3JhcHBlZA==','cHVibGlj','30000000-0000-4000-8000-000000000001',
    'b25l','e30=','[{"peerId":"1","start":0,"end":2}]') AS id;
SELECT public.create_vault_with_genesis(
    repeat('1',64),'d3JhcHBlZA==','cHVibGlj','30000000-0000-4000-8000-000000000003',
    'dHdv','e30=','[{"peerId":"1","start":0,"end":6}]');
CREATE FUNCTION pg_temp.append_ranges(ranges jsonb) RETURNS SETOF uuid LANGUAGE sql AS $$
    SELECT public.append_vault_ops((SELECT id FROM fixture),repeat('1',64),
        jsonb_build_array(jsonb_build_object('id','30000000-0000-4000-8000-000000000002',
            'encrypted_data','dGhyZWU=','version_vector','e30=','ranges',ranges)));
$$;
CREATE FUNCTION pg_temp.missing(clock jsonb, page_size integer DEFAULT 10, after_id uuid DEFAULT NULL)
RETURNS TABLE(op_id uuid, total bigint, genesis boolean, more boolean) LANGUAGE sql AS $$
    SELECT id,total_count,has_genesis,has_more FROM public.read_missing_ops(
        repeat('1',64),(SELECT id FROM fixture),clock,page_size,NULL,CASE WHEN after_id IS NOT NULL THEN now() END,after_id);
$$;
SELECT throws_ok($$SELECT pg_temp.append_ranges('[]')$$,'22023','missing operation ranges','empty ranges rejected');
SELECT throws_ok($$SELECT pg_temp.append_ranges('[{"peerId":"1","start":1,"end":1}]')$$,
    '22023','invalid operation range','zero width rejected');
SELECT throws_ok($$SELECT pg_temp.append_ranges('[{"peerId":"18446744073709551616","start":0,"end":1}]')$$,
    '23514',NULL,'peer outside uint64 rejected');
SELECT throws_ok($$SELECT pg_temp.append_ranges(
    '[{"peerId":"1","start":2,"end":3},{"peerId":"1","start":3,"end":4}]')$$,
    '23505',NULL,'duplicate peer range rejected');
SELECT is((SELECT count(*) FROM pg_temp.missing('{}')),1::bigint,'failed index insert rolls back payload');
SELECT is((SELECT count(*) FROM pg_temp.append_ranges(
    '[{"peerId":"1","start":2,"end":5},{"peerId":"18446744073709551615","start":0,"end":3}]')),
    1::bigint,'multi-peer payload appended');
SELECT is_empty($$SELECT pg_temp.append_ranges(
    '[{"peerId":"18446744073709551615","start":0,"end":3},{"peerId":"1","start":2,"end":5}]')$$,
    'identical ranges in different order are an idempotent retry');
SELECT throws_ok($$SELECT pg_temp.append_ranges('[{"peerId":"1","start":2,"end":4}]')$$,
    '23505','operation identity conflict','same payload cannot rewrite ranges');
SELECT throws_ok('UPDATE public.vault_op_ranges SET end_counter=42','P0001','vault_ops is append-only',
    'range metadata is immutable');
SELECT is_empty($$SELECT FROM pg_temp.missing('{"1":5,"18446744073709551615":3}')$$,
    'covered clock skips every operation, including same peers in another vault');
SELECT is((SELECT op_id FROM pg_temp.missing('{"1":5}')),
    '30000000-0000-4000-8000-000000000002'::uuid,'unknown peer starts at zero');
SELECT is((SELECT total FROM pg_temp.missing('{"1":4}')),1::bigint,
    'one missing payload even when two ranges are missing');
SELECT is((SELECT count(*) FROM pg_temp.missing('{"1":1}')),2::bigint,'partial range replays entire payload');
SELECT ok((SELECT genesis AND total=2 AND more FROM pg_temp.missing('{}',1)),
    'full replay reports the real genesis flag, total and continuation');
SELECT ok((SELECT genesis AND total IS NULL AND NOT more
    FROM pg_temp.missing('{}',1,'30000000-0000-4000-8000-000000000001')),
    'full replay continuation does not recount and signals last page');
SELECT is((SELECT op_id FROM pg_temp.missing('{"1":0}',1,'30000000-0000-4000-8000-000000000001')),
    '30000000-0000-4000-8000-000000000002'::uuid,'equal timestamps page by distinct operation ID');
SELECT is_empty($$SELECT FROM pg_temp.missing('{"1":5,"18446744073709551615":3}',1,
    '30000000-0000-4000-8000-000000000001')$$,'cursor path skips fully covered operations');
SELECT throws_ok($$SELECT public.read_missing_ops(repeat('1',64),(SELECT id FROM fixture),'{}',1,NULL,now())$$,
    '22023','invalid operation page','partial cursor rejected');
SELECT throws_ok($$SELECT pg_temp.missing('{"1":-1}')$$,'22023','invalid operation clock','negative counter denied');
SELECT throws_ok($$SELECT public.read_sync_totals(repeat('2',64),(SELECT id FROM fixture))$$,
    '42501','vault access denied','nonmember cannot count operations');
UPDATE public.vaults SET genesis_op_id='30000000-0000-4000-8000-000000000003' WHERE id=(SELECT id FROM fixture);
SELECT ok((SELECT NOT genesis FROM pg_temp.missing('{}',1)),'another vault cannot supply the genesis marker');
SELECT * FROM finish();
ROLLBACK;
