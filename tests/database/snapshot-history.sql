BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(16);

SELECT ok(NOT has_table_privilege('anon','public.vault_snapshot_history','SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('authenticated','public.vault_snapshot_history','SELECT,INSERT,UPDATE,DELETE'),
    'browser roles have no direct access');
SELECT ok(NOT has_table_privilege('service_role','public.vault_snapshot_history','SELECT')
    AND NOT has_table_privilege('service_role','public.vault_snapshot_history','INSERT,UPDATE,DELETE'),
    'server has no direct access to historical snapshots');
SELECT ok(NOT EXISTS (
    SELECT FROM (VALUES ('anon'),('authenticated'),('service_role')) AS r(role_name)
    WHERE has_function_privilege(role_name,'public.archive_vault_snapshot()','EXECUTE')
        OR has_sequence_privilege(role_name,'public.vault_snapshot_history_id_seq','USAGE,SELECT,UPDATE')
), 'archive trigger and identity sequence remain internal');
SELECT ok(NOT EXISTS (
    SELECT FROM pg_publication_tables WHERE schemaname='public' AND tablename='vault_snapshot_history'
), 'history remains outside realtime');

CREATE TEMP TABLE fixtures AS SELECT n, public.create_vault_for_owner(
    repeat(n::text,64),'d3JhcHBlZA==','cHVibGlj') AS id FROM generate_series(1,2) n;
CREATE FUNCTION pg_temp.save_fixture(owner_number integer, revision integer) RETURNS uuid
LANGUAGE sql AS $$
    SELECT public.save_vault_snapshot(id,repeat(owner_number::text,64),
        encode(convert_to('snapshot-' || revision, 'UTF8'),'base64'),
        'vector-' || revision,revision,'clock-' || revision)
    FROM fixtures WHERE n = owner_number;
$$;
SELECT pg_temp.save_fixture(1,1);
SELECT is_empty('SELECT * FROM public.vault_snapshot_history','initial insert does not make a duplicate');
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
SELECT is((SELECT array_agg(version_vector ORDER BY id DESC) FROM public.vault_snapshot_history
    WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)),
    ARRAY['vector-5','vector-4','vector-3','vector-2'],'only the four most recent predecessors survive');
SELECT is((SELECT encrypted_data FROM public.vault_snapshot_history
    WHERE vault_id=(SELECT id FROM fixtures WHERE n=1) AND version_vector='vector-5'),
    encode(convert_to('snapshot-5','UTF8'),'base64'),'ciphertext and vector stay paired');
SELECT is((SELECT version_vector FROM public.vault_snapshots WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)),
    'vector-6','latest snapshot remains separate');
SELECT pg_temp.save_fixture(1,6);
SELECT is((SELECT array_agg(version_vector ORDER BY id DESC) FROM public.vault_snapshot_history
    WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)),
    ARRAY['vector-5','vector-4','vector-3','vector-2'],'identical retry consumes no slot');
SELECT pg_temp.save_fixture(1,4);
SELECT is((SELECT array_agg(version_vector ORDER BY id DESC) FROM public.vault_snapshot_history
    WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)),
    ARRAY['vector-6','vector-5','vector-3','vector-2'],'restoring a prior ciphertext keeps distinct predecessors');
SAVEPOINT failed_replace;
SELECT pg_temp.save_fixture(1,7);
ROLLBACK TO SAVEPOINT failed_replace;
SELECT is((SELECT array_agg(version_vector ORDER BY id DESC) FROM public.vault_snapshot_history
    WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)),
    ARRAY['vector-6','vector-5','vector-3','vector-2'],'history rolls back with a failed replacement');
DELETE FROM public.vaults WHERE id=(SELECT id FROM fixtures WHERE n=1);
SELECT is_empty('SELECT FROM public.vault_snapshot_history WHERE vault_id=(SELECT id FROM fixtures WHERE n=1)',
    'physical deletion cascades to historical snapshots');
SELECT is((SELECT version_vector FROM public.vault_snapshot_history WHERE vault_id=(SELECT id FROM fixtures WHERE n=2)),
    'vector-1','other vault retains its own history');
SELECT * FROM finish();
ROLLBACK;
