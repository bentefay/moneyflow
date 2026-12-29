CREATE OR REPLACE FUNCTION public.read_missing_ops(
    p_pubkey_hash text, p_vault_id uuid, p_clock jsonb, p_limit integer,
    p_delegation_id uuid DEFAULT NULL, p_after_created_at timestamptz DEFAULT NULL, p_after_id uuid DEFAULT NULL
) RETURNS TABLE (
    id uuid, version_vector text, author_pubkey_hash text, created_at timestamptz,
    encrypted_data text, total_count bigint, has_genesis boolean, has_more boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
    genesis_id uuid;
    genesis_present boolean;
    replay_count bigint;
BEGIN
    SELECT m.genesis_op_id INTO genesis_id
    FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
    WHERE m.vault_id = p_vault_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    IF (p_after_created_at IS NULL) <> (p_after_id IS NULL) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'invalid operation page' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_clock) IS DISTINCT FROM 'object' OR EXISTS (
        SELECT FROM jsonb_each(p_clock) c
        WHERE c.key !~ '^(0|[1-9][0-9]{0,19})$'
           OR (length(c.key) = 20 AND c.key COLLATE "C" > '18446744073709551615')
           OR jsonb_typeof(c.value) <> 'number' OR c.value::text !~ '^[0-9]+$'
           OR c.value::numeric > 2147483647
    ) THEN
        RAISE EXCEPTION 'invalid operation clock' USING ERRCODE = '22023';
    END IF;

    genesis_present := EXISTS (SELECT FROM public.vault_ops o
        WHERE o.id = genesis_id AND o.vault_id = p_vault_id);
    -- Continuations walk the vault's chronological index once across pages.
    -- Probe by operation ID so a large backlog is never recounted or re-sorted.
    IF p_after_id IS NOT NULL THEN
        RETURN QUERY
        WITH candidates AS MATERIALIZED (
            SELECT o.id, o.created_at
            FROM public.vault_ops o
            WHERE o.vault_id = p_vault_id AND (o.created_at, o.id) > (p_after_created_at, p_after_id)
              AND (p_clock = '{}'::jsonb OR EXISTS (
                  SELECT FROM public.vault_op_ranges r
                  WHERE r.op_id = o.id AND r.vault_id = p_vault_id
                    AND r.end_counter > coalesce((p_clock->>r.peer_id)::integer, 0)
                  OFFSET 0
              ))
            ORDER BY o.created_at, o.id LIMIT (p_limit + 1)
        )
        SELECT c.id, payload.version_vector, payload.author_pubkey_hash, c.created_at,
               payload.encrypted_data, NULL::bigint, genesis_present,
               lead(c.id) OVER (ORDER BY c.created_at, c.id) IS NOT NULL
        FROM candidates c CROSS JOIN LATERAL (
            SELECT o.version_vector, o.author_pubkey_hash, o.encrypted_data FROM public.vault_ops o
            WHERE o.id = c.id AND o.vault_id = p_vault_id
            OFFSET 0
        ) payload
        ORDER BY c.created_at, c.id LIMIT p_limit;
        RETURN;
    END IF;
    IF p_clock = '{}'::jsonb THEN
        SELECT count(*) INTO replay_count FROM public.vault_ops o WHERE o.vault_id = p_vault_id;
        RETURN QUERY
        SELECT o.id, o.version_vector, o.author_pubkey_hash, o.created_at,
               o.encrypted_data, replay_count, genesis_present,
               row_number() OVER (ORDER BY o.created_at, o.id) < replay_count
        FROM public.vault_ops o WHERE o.vault_id = p_vault_id
        ORDER BY o.created_at, o.id LIMIT p_limit;
        RETURN;
    END IF;

    -- Keep the range scan parameterized per peer. An unknown peer starts at zero.
    -- Deduplicate before ordering and counting, then fetch only this page of ciphertext.
    RETURN QUERY
    WITH missing AS (
        SELECT DISTINCT hit.op_id
        FROM public.vault_op_peers p
        CROSS JOIN LATERAL (
            SELECT r.op_id FROM public.vault_op_ranges r
            WHERE r.vault_id = p_vault_id AND r.peer_id = p.peer_id
              AND r.end_counter > coalesce((p_clock->>p.peer_id)::integer, 0)
            OFFSET 0
        ) hit WHERE p.vault_id = p_vault_id
    ), page AS MATERIALIZED (
        SELECT m.op_id, meta.created_at, count(*) OVER () AS matches
        FROM missing m CROSS JOIN LATERAL (
            SELECT o.created_at FROM public.vault_ops o
            WHERE o.id = m.op_id AND o.vault_id = p_vault_id
            OFFSET 0
        ) meta
        ORDER BY meta.created_at, m.op_id LIMIT p_limit
    )
    SELECT p.op_id, payload.version_vector, payload.author_pubkey_hash, p.created_at,
           payload.encrypted_data, p.matches, genesis_present,
           row_number() OVER (ORDER BY p.created_at, p.op_id) < p.matches
    FROM page p CROSS JOIN LATERAL (
        SELECT o.version_vector, o.author_pubkey_hash, o.encrypted_data FROM public.vault_ops o
        WHERE o.id = p.op_id AND o.vault_id = p_vault_id
        OFFSET 0
    ) payload
    ORDER BY p.created_at, p.op_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.read_missing_ops(text,uuid,jsonb,integer,uuid,timestamptz,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_missing_ops(text,uuid,jsonb,integer,uuid,timestamptz,uuid) TO service_role;
