BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(26);

SELECT ok(NOT has_table_privilege('anon','public.vault_snapshot_versions','SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('authenticated','public.vault_snapshot_versions','SELECT,INSERT,UPDATE,DELETE'),
    'browser roles have no direct access');
SELECT ok(NOT has_table_privilege('service_role','public.vault_snapshot_versions','SELECT')
    AND NOT has_table_privilege('service_role','public.vault_snapshot_versions','INSERT,UPDATE,DELETE'),
    'server has no direct access to historical snapshots');
SELECT ok(NOT EXISTS (
    SELECT FROM (VALUES ('anon'),('authenticated'),('service_role')) AS r(role_name)
    WHERE has_function_privilege(role_name,'public.valid_loro_clock(jsonb)','EXECUTE')
), 'clock validator stays internal');
SELECT ok(NOT EXISTS (
    SELECT FROM pg_publication_tables WHERE schemaname='public' AND tablename IN ('vault_snapshots','vault_snapshot_versions')
), 'history remains outside realtime');

CREATE TEMP TABLE fixtures AS SELECT n, public.create_vault_for_owner(
    repeat(n::text,64),'d3JhcHBlZA==','cHVibGlj') AS id FROM generate_series(1,2) n;
CREATE FUNCTION pg_temp.save_fixture(owner_number integer, revision integer) RETURNS uuid
LANGUAGE sql AS $$
    SELECT public.save_vault_snapshot(id,repeat(owner_number::text,64),
        encode(convert_to('snapshot-' || revision, 'UTF8'),'base64'),
        'vector-' || revision,revision,'clock-' || revision,
        jsonb_build_object('1',revision,'18446744073709551615',revision*2))
    FROM fixtures WHERE n = owner_number;
$$;
SELECT pg_temp.save_fixture(1,1);
SELECT is((SELECT count(*) FROM public.vault_snapshots WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)),1::bigint,'initial insert does not make a duplicate');
SELECT pg_temp.save_fixture(2,1);
SELECT pg_temp.save_fixture(2,2);
DO $$
BEGIN
    FOR revision IN 2..6 LOOP
        PERFORM pg_temp.save_fixture(1,revision);
    END LOOP;
END;
$$;
SELECT is((SELECT version_vector FROM public.read_sync_snapshot(repeat('1',64),
    (SELECT id FROM fixtures WHERE n=1))), 'vector-6','scoped current snapshot metadata');
SELECT is((SELECT encrypted_data FROM public.read_sync_snapshot(repeat('1',64),
    (SELECT id FROM fixtures WHERE n=1),NULL,3,true)),encode(convert_to('snapshot-2','UTF8'),'base64'),
    'scoped fourth historical ciphertext');
SELECT throws_ok($$SELECT public.read_sync_snapshot(repeat('2',64),
    (SELECT id FROM fixtures WHERE n=1),NULL,0,true)$$,'42501','vault access denied','cross vault history denied');
CREATE FUNCTION pg_temp.retained() RETURNS text[] LANGUAGE sql AS $$
    SELECT array_agg(version_vector ORDER BY revision DESC) FROM public.vault_snapshots
        WHERE vault_id=(SELECT id FROM fixtures WHERE n=1);
$$;
SELECT is(pg_temp.retained(), ARRAY['vector-6','vector-5','vector-4','vector-3','vector-2'],
    'only five distinct snapshots survive');
SELECT is((SELECT encrypted_data FROM public.vault_snapshots
    WHERE vault_id=(SELECT id FROM fixtures WHERE n=1) AND version_vector='vector-5'),
    encode(convert_to('snapshot-5','UTF8'),'base64'),'ciphertext and vector stay paired');
SELECT is((SELECT count(*) FROM public.vault_snapshot_versions WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)),
    10::bigint,'eviction removes the evicted snapshot counters');
SELECT is((SELECT count(*) FROM public.vault_peers WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)),
    2::bigint, 'all snapshots share one peer registry per vault');
SELECT is((SELECT version_vector FROM public.read_sync_snapshot(repeat('1',64),
    (SELECT id FROM fixtures WHERE n=1),NULL,0,true,'{"1":5,"18446744073709551615":6}')),
    'vector-3', 'the newest candidate must satisfy every peer ceiling');
SELECT is((SELECT version_vector FROM public.read_sync_snapshot(repeat('1',64),
    (SELECT id FROM fixtures WHERE n=1),NULL,1,false,'{"1":5,"18446744073709551615":6}')),
    'vector-2', 'matching candidates are newest first');
SELECT is((SELECT version_vector FROM public.read_sync_snapshot(repeat('1',64),
    (SELECT id FROM fixtures WHERE n=1),NULL,0,true,'{"1":6}')), 'vector-5',
    'when no clock matches, try all prior snapshots newest first');
SELECT is((SELECT array_agg(candidate.version_vector ORDER BY positions.n)
    FROM generate_series(0,3) positions(n)
    CROSS JOIN LATERAL public.read_sync_snapshot(repeat('1',64),
        (SELECT id FROM fixtures WHERE n=1),NULL,positions.n,false,'{"1":5,"18446744073709551615":6}') candidate),
    ARRAY['vector-3','vector-2','vector-5','vector-4'],
    'each candidate is tried once, including fallback for uncertain metadata');
SELECT throws_ok($$SELECT public.read_sync_snapshot(repeat('1',64),
    (SELECT id FROM fixtures WHERE n=1),NULL,0,true,'{"1":-1}')$$,'22023','invalid snapshot clock',
    'invalid recovery bounds are rejected');
SELECT throws_ok($$SELECT public.save_vault_snapshot((SELECT id FROM fixtures WHERE n=1),repeat('1',64),
    'dGVzdA==','bad',1,'clock','{}')$$,'22023','invalid snapshot clock','snapshot cannot omit all counters');
SELECT throws_ok($$SELECT public.save_vault_snapshot((SELECT id FROM fixtures WHERE n=1),repeat('1',64),
    encode(convert_to('snapshot-6','UTF8'),'base64'),'vector-6',6,'clock','{"1":1}')$$,
    '23505','snapshot identity conflict','retry cannot rewrite the indexed counters');
SELECT throws_ok($$SELECT public.read_sync_snapshot(repeat('2',64),
    (SELECT id FROM fixtures WHERE n=1),NULL,0,true,'{"1":10}')$$,'42501','vault access denied',
    'the prioritized query also checks membership');
SELECT pg_temp.save_fixture(1,6);
SELECT is(pg_temp.retained(), ARRAY['vector-6','vector-5','vector-4','vector-3','vector-2'],'identical retry consumes no slot');
SELECT pg_temp.save_fixture(1,4);
SELECT is(pg_temp.retained(), ARRAY['vector-4','vector-6','vector-5','vector-3','vector-2'],'restoring a prior ciphertext keeps distinct predecessors');
SAVEPOINT failed_replace;
SELECT pg_temp.save_fixture(1,7);
ROLLBACK TO SAVEPOINT failed_replace;
SELECT is(pg_temp.retained(), ARRAY['vector-4','vector-6','vector-5','vector-3','vector-2'],'history rolls back with a failed replacement');
DELETE FROM public.vaults WHERE id=(SELECT id FROM fixtures WHERE n=1);
SELECT is_empty('SELECT FROM public.vault_snapshot_versions WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)',
    'physical deletion cascades to historical snapshots');
SELECT is_empty('SELECT FROM public.vault_snapshots WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)',
    'vault deletion removes all five snapshots');
SELECT is((SELECT version_vector FROM public.vault_snapshots WHERE vault_id=(SELECT id FROM fixtures WHERE n=2) ORDER BY revision LIMIT 1),
    'vector-1','other vault retains its own history');
SELECT * FROM finish();
ROLLBACK;
