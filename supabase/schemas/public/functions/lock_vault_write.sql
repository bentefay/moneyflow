-- Acquire locks in vault, member, delegation order, shared with all writers.
CREATE OR REPLACE FUNCTION public.lock_vault_write(
    p_vault_id uuid, p_pubkey_hash text, p_key_version integer, p_delegation_id uuid
) RETURNS boolean LANGUAGE plpgsql SET search_path TO ''
AS $function$
DECLARE
    current_version integer;
BEGIN
    SELECT key_version INTO current_version FROM public.vaults
        WHERE id = p_vault_id AND deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    PERFORM 1 FROM public.vault_memberships
        WHERE vault_id = p_vault_id AND pubkey_hash = p_pubkey_hash FOR SHARE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    IF p_key_version IS DISTINCT FROM current_version THEN
        RAISE EXCEPTION 'vault key changed' USING ERRCODE = 'PT409';
    END IF;
    IF p_delegation_id IS NOT NULL THEN
        PERFORM 1 FROM public.session_delegations d WHERE d.id = p_delegation_id
            AND d.pubkey_hash = p_pubkey_hash AND d.vault_id = p_vault_id
            AND d.expires_at > clock_timestamp() FOR SHARE;
        RETURN FOUND;
    END IF;
    RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_vault_write(uuid,text,integer,uuid) FROM PUBLIC, anon, authenticated, service_role;
