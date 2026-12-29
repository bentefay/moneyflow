CREATE OR REPLACE FUNCTION public.read_sync_totals(
    p_pubkey_hash text, p_vault_id uuid, p_delegation_id uuid DEFAULT NULL
) RETURNS TABLE (op_count bigint, byte_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
        WHERE m.vault_id = p_vault_id
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT count(*), coalesce(sum(octet_length(o.encrypted_data)), 0)
    FROM public.vault_updates o WHERE o.vault_id = p_vault_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.read_sync_totals(text,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_sync_totals(text,uuid,uuid) TO service_role;
