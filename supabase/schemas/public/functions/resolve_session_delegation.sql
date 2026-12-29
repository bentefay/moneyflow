CREATE OR REPLACE FUNCTION public.resolve_session_delegation(p_delegation_id uuid, p_session_pubkey_hash text)
RETURNS TABLE(pubkey_hash text, vault_id uuid, encrypted_vault_key text)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $function$
    SELECT d.pubkey_hash, d.vault_id, d.encrypted_vault_key
    FROM public.session_delegations d JOIN public.vaults v ON v.id = d.vault_id
    WHERE d.id = p_delegation_id AND d.session_pubkey_hash = p_session_pubkey_hash
        AND d.expires_at > clock_timestamp() AND v.deleted_at IS NULL;
$function$;

REVOKE ALL ON FUNCTION public.resolve_session_delegation(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_session_delegation(uuid,text) TO service_role;
