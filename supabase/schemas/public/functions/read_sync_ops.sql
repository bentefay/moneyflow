-- Page clocks separately from payloads. Each request rechecks current authority.
CREATE OR REPLACE FUNCTION public.read_sync_ops(
    p_pubkey_hash text, p_vault_id uuid, p_offset integer, p_limit integer,
    p_delegation_id uuid DEFAULT NULL, p_ids uuid[] DEFAULT NULL
) RETURNS TABLE (
    id uuid, version_vector text, author_pubkey_hash text, created_at timestamptz,
    encrypted_data text, byte_count integer, total_count bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
    row_count_at_start bigint;
BEGIN
    IF p_vault_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
        WHERE m.vault_id = p_vault_id
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    IF p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000
       OR cardinality(p_ids) > 100 THEN
        RAISE EXCEPTION 'invalid operation page' USING ERRCODE = '22023';
    END IF;

    IF p_ids IS NULL THEN
        IF p_offset = 0 THEN
            SELECT count(*) INTO row_count_at_start FROM public.vault_ops o WHERE o.vault_id = p_vault_id;
        END IF;
        RETURN QUERY
        SELECT o.id, o.version_vector, o.author_pubkey_hash, o.created_at,
               NULL::text, octet_length(o.encrypted_data), row_count_at_start
        FROM public.vault_ops o
        WHERE o.vault_id = p_vault_id
        ORDER BY o.created_at, o.id LIMIT p_limit OFFSET p_offset;
    ELSE
        IF p_offset = 0 THEN
            SELECT count(*) INTO row_count_at_start FROM public.vault_ops o
            WHERE o.vault_id = p_vault_id AND o.id = ANY(p_ids);
        END IF;
        RETURN QUERY
        SELECT o.id, NULL::text, NULL::text, NULL::timestamptz,
               o.encrypted_data, octet_length(o.encrypted_data), row_count_at_start
        FROM public.vault_ops o
        WHERE o.vault_id = p_vault_id AND o.id = ANY(p_ids)
        ORDER BY o.id LIMIT p_limit OFFSET p_offset;
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.read_sync_ops(text,uuid,integer,integer,uuid,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_sync_ops(text,uuid,integer,integer,uuid,uuid[]) TO service_role;
