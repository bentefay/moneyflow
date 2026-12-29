CREATE OR REPLACE FUNCTION public.save_vault_snapshot(
    p_vault_id uuid, p_pubkey_hash text, p_encrypted_data text,
    p_version_vector text, p_version integer, p_hlc_timestamp text, p_clock jsonb,
    p_delegation_id uuid DEFAULT NULL, p_key_version integer DEFAULT 1
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
    saved_id uuid;
    next_revision bigint;
BEGIN
    -- Serialize writers before taking shared authorization locks. A transaction
    -- timestamp or UUID does not establish the order of concurrent replacements.
    PERFORM FROM public.vaults WHERE id = p_vault_id AND deleted_at IS NULL FOR NO KEY UPDATE;
    IF NOT public.lock_vault_write(p_vault_id, p_pubkey_hash, p_key_version, p_delegation_id) THEN
        RETURN NULL;
    END IF;
    IF NOT public.valid_loro_clock(p_clock) OR NOT EXISTS (
        SELECT FROM jsonb_each_text(p_clock) WHERE value::integer > 0
    ) THEN
        RAISE EXCEPTION 'invalid snapshot clock' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(max(s.revision), 0) + 1 INTO next_revision
        FROM public.vault_snapshots s WHERE s.vault_id = p_vault_id;
    SELECT s.id INTO saved_id FROM public.vault_snapshots s
        WHERE s.vault_id = p_vault_id AND s.encrypted_data = p_encrypted_data;

    IF saved_id IS NOT NULL THEN
        -- A retry gets a new server timestamp. Keep the original metadata and
        -- reject any attempt to change the recovery filter for the same bytes.
        IF EXISTS (SELECT FROM public.vault_snapshots s WHERE s.id = saved_id
                AND s.version_vector IS DISTINCT FROM p_version_vector)
            OR (SELECT jsonb_object_agg(v.peer_id, v.counter) FROM public.vault_snapshot_versions v
                WHERE v.vault_id = p_vault_id AND v.snapshot_id = saved_id) IS DISTINCT FROM p_clock THEN
            RAISE EXCEPTION 'snapshot identity conflict' USING ERRCODE = '23505';
        END IF;
        UPDATE public.vault_snapshots SET revision = next_revision
            WHERE id = saved_id AND revision < next_revision - 1;
        RETURN saved_id;
    END IF;

    INSERT INTO public.vault_snapshots (vault_id, encrypted_data, version_vector, version, hlc_timestamp, revision)
    VALUES (p_vault_id, p_encrypted_data, p_version_vector, p_version, p_hlc_timestamp, next_revision)
    RETURNING id INTO saved_id;
    INSERT INTO public.vault_peers (vault_id, peer_id)
        SELECT p_vault_id, key FROM jsonb_each(p_clock) ORDER BY key ON CONFLICT DO NOTHING;
    INSERT INTO public.vault_snapshot_versions (vault_id, snapshot_id, peer_id, counter)
        SELECT p_vault_id, saved_id, key, value::integer FROM jsonb_each_text(p_clock);

    DELETE FROM public.vault_snapshots WHERE vault_id = p_vault_id
        AND id IN (SELECT s.id FROM public.vault_snapshots s
            WHERE s.vault_id = p_vault_id ORDER BY s.revision DESC OFFSET 5);
    RETURN saved_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_vault_snapshot(uuid,text,text,text,integer,text,jsonb,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_vault_snapshot(uuid,text,text,text,integer,text,jsonb,uuid,integer) TO service_role;
