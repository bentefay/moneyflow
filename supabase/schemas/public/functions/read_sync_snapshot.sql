-- Current snapshot (-1) or one of four prior versions, ranked by clock compatibility then recency.
CREATE OR REPLACE FUNCTION public.read_sync_snapshot(
    p_pubkey_hash text, p_vault_id uuid, p_delegation_id uuid DEFAULT NULL,
    p_index integer DEFAULT -1, p_include_data boolean DEFAULT false, p_max_clock jsonb DEFAULT NULL
) RETURNS TABLE (
    id uuid, version integer, hlc_timestamp text, encrypted_data text,
    created_at timestamptz, version_vector text, updated_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    IF p_vault_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
        WHERE m.vault_id = p_vault_id
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;

    IF p_index = -1 THEN
        RETURN QUERY
        SELECT s.id, s.version, s.hlc_timestamp, CASE WHEN p_include_data THEN s.encrypted_data END,
               s.created_at, s.version_vector, s.updated_at
        FROM public.vault_snapshots s
        WHERE s.vault_id = p_vault_id ORDER BY s.revision DESC LIMIT 1;
    ELSIF p_index BETWEEN 0 AND 3 THEN
        IF p_max_clock IS NOT NULL AND NOT public.valid_loro_clock(p_max_clock) THEN
            RAISE EXCEPTION 'invalid snapshot clock' USING ERRCODE = '22023';
        END IF;
        RETURN QUERY
        SELECT NULL::uuid, NULL::integer, NULL::text, CASE WHEN p_include_data THEN h.encrypted_data END,
               NULL::timestamptz, h.version_vector, NULL::timestamptz
        FROM (
            SELECT s.id, s.vault_id, s.revision, s.encrypted_data, s.version_vector
            FROM public.vault_snapshots s WHERE s.vault_id = p_vault_id
            ORDER BY s.revision DESC OFFSET 1
        ) h
        -- Client-supplied clocks can guide recovery, but cannot rule out a usable snapshot.
        ORDER BY (p_max_clock IS NOT NULL AND EXISTS (
            SELECT FROM public.vault_snapshot_versions v
            WHERE v.vault_id = h.vault_id AND v.snapshot_id = h.id
              AND v.counter > coalesce((p_max_clock->>v.peer_id)::integer, 0)
        )) ASC, h.revision DESC LIMIT 1 OFFSET p_index;
    ELSE
        RAISE EXCEPTION 'invalid recovery index' USING ERRCODE = '22023';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.read_sync_snapshot(text,uuid,uuid,integer,boolean,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_sync_snapshot(text,uuid,uuid,integer,boolean,jsonb) TO service_role;
