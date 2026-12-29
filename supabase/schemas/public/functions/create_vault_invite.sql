CREATE OR REPLACE FUNCTION public.create_vault_invite(
    p_vault_id uuid, p_owner_pubkey_hash text, p_invite_pubkey text, p_redemption_pubkey text,
    p_encrypted_vault_key text, p_role text, p_expiry_hours integer, p_confirm_owner boolean, p_key_version integer
) RETURNS TABLE(id uuid, expires_at timestamp with time zone)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    PERFORM 1 FROM public.vaults v WHERE v.id = p_vault_id AND v.deleted_at IS NULL AND v.key_version = p_key_version FOR SHARE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    IF p_role = 'owner' AND p_confirm_owner IS NOT TRUE
        OR p_expiry_hours NOT BETWEEN 1 AND 168
        OR p_redemption_pubkey IS NULL OR length(p_redemption_pubkey) <> 44
    THEN
        RETURN;
    END IF;
    PERFORM 1 FROM public.vault_memberships m
        WHERE m.vault_id = p_vault_id AND m.pubkey_hash = p_owner_pubkey_hash AND m.role = 'owner' FOR SHARE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    RETURN QUERY INSERT INTO public.vault_invites AS i (
        vault_id, created_by, invite_pubkey, redemption_pubkey, encrypted_vault_key, role, expires_at
    ) VALUES (
        p_vault_id, p_owner_pubkey_hash, p_invite_pubkey, p_redemption_pubkey, p_encrypted_vault_key,
        p_role, clock_timestamp() + make_interval(hours => p_expiry_hours)
    ) RETURNING i.id, i.expires_at;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_vault_invite(uuid,text,text,text,text,text,integer,boolean,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_vault_invite(uuid,text,text,text,text,text,integer,boolean,integer) TO service_role;
