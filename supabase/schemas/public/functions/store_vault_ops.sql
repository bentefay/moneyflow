-- Internal to authenticated append and atomic genesis. Insert the batch as a
-- set, then verify any concurrent retries against the winning immutable rows.
CREATE OR REPLACE FUNCTION public.store_vault_ops(
    p_vault_id uuid, p_author text, p_ops jsonb
) RETURNS SETOF uuid LANGUAGE plpgsql SET search_path TO ''
AS $function$
DECLARE
    inserted_ids uuid[];
BEGIN
    IF EXISTS (
        SELECT FROM jsonb_array_elements(p_ops) op
        WHERE jsonb_typeof(op->'ranges') IS DISTINCT FROM 'array' OR op->'ranges' = '[]'::jsonb
    ) THEN
        RAISE EXCEPTION 'missing operation ranges' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT FROM jsonb_array_elements(p_ops) op, jsonb_array_elements(op->'ranges') r
        WHERE jsonb_typeof(r->'peerId') IS DISTINCT FROM 'string'
           OR jsonb_typeof(r->'start') IS DISTINCT FROM 'number'
           OR jsonb_typeof(r->'end') IS DISTINCT FROM 'number'
           OR r->>'start' !~ '^[0-9]+$' OR r->>'end' !~ '^[0-9]+$'
           OR (r->>'end')::numeric > 2147483647
           OR (r->>'start')::numeric >= (r->>'end')::numeric
           OR r - 'peerId' - 'start' - 'end' <> '{}'::jsonb
    ) THEN
        RAISE EXCEPTION 'invalid operation range' USING ERRCODE = '22023';
    END IF;

    WITH inserted AS (
        INSERT INTO public.vault_ops (id, vault_id, encrypted_data, version_vector, author_pubkey_hash)
            SELECT i.id, p_vault_id, i.encrypted_data, i.version_vector, p_author
            FROM jsonb_to_recordset(p_ops) AS i(id uuid, encrypted_data text, version_vector text)
            ORDER BY i.id ON CONFLICT (id) DO NOTHING RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO inserted_ids FROM inserted;

    INSERT INTO public.vault_op_peers (vault_id, peer_id)
        SELECT DISTINCT p_vault_id, r->>'peerId'
        FROM jsonb_to_recordset(p_ops) AS i(id uuid, ranges jsonb)
        JOIN unnest(inserted_ids) AS added(id) USING (id)
        CROSS JOIN LATERAL jsonb_array_elements(i.ranges) r
        ORDER BY 2 ON CONFLICT DO NOTHING;
    INSERT INTO public.vault_op_ranges (vault_id, op_id, peer_id, start_counter, end_counter)
        SELECT p_vault_id, i.id, r->>'peerId', (r->>'start')::integer, (r->>'end')::integer
        FROM jsonb_to_recordset(p_ops) AS i(id uuid, ranges jsonb)
        JOIN unnest(inserted_ids) AS added(id) USING (id)
        CROSS JOIN LATERAL jsonb_array_elements(i.ranges) r;

    IF cardinality(inserted_ids) < jsonb_array_length(p_ops) AND EXISTS (
        SELECT FROM jsonb_to_recordset(p_ops) AS i(id uuid, encrypted_data text, version_vector text, ranges jsonb)
        WHERE NOT EXISTS (
            SELECT FROM public.vault_ops o
            WHERE o.id = i.id AND o.vault_id = p_vault_id AND o.author_pubkey_hash = p_author
                AND o.encrypted_data = i.encrypted_data AND o.version_vector = i.version_vector
                AND (SELECT jsonb_agg(jsonb_build_object('peerId', r.peer_id, 'start', r.start_counter,
                        'end', r.end_counter) ORDER BY r.peer_id)
                     FROM public.vault_op_ranges r WHERE r.op_id = i.id)
                    = (SELECT jsonb_agg(item ORDER BY item->>'peerId') FROM jsonb_array_elements(i.ranges) item)
        )
    ) THEN
        RAISE EXCEPTION 'operation identity conflict' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT unnest(inserted_ids);
END;
$function$;
REVOKE ALL ON FUNCTION public.store_vault_ops(uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
