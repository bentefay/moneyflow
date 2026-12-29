CREATE OR REPLACE FUNCTION public.accept_vault_invite(
    p_invite_id uuid, p_vault_id uuid, p_role text, p_invite_pubkey text, p_redemption_pubkey text,
    p_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text
) RETURNS TABLE(vault_id uuid, role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    PERFORM 1 FROM public.vaults WHERE id = p_vault_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    -- The service verified the detached proof. Match every signed invite field under lock.
    PERFORM 1 FROM public.vault_invites i
        JOIN public.vault_memberships m ON m.vault_id = i.vault_id AND m.pubkey_hash = i.created_by
        WHERE i.id = p_invite_id AND i.vault_id = p_vault_id AND i.role = p_role
          AND i.invite_pubkey = p_invite_pubkey AND i.redemption_pubkey = p_redemption_pubkey
          AND m.role = 'owner'
        FOR SHARE OF m FOR UPDATE OF i;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    DELETE FROM public.vault_invites i WHERE i.id = p_invite_id AND i.expires_at > clock_timestamp();
    IF NOT FOUND THEN
        RETURN;
    END IF;
    INSERT INTO public.vault_memberships (vault_id, pubkey_hash, encrypted_vault_key, role, enc_public_key)
        VALUES (p_vault_id, p_pubkey_hash, p_encrypted_vault_key, p_role, p_enc_public_key);
    RETURN QUERY SELECT p_vault_id, p_role;
END;
$function$;

REVOKE ALL ON FUNCTION public.accept_vault_invite(uuid,uuid,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_vault_invite(uuid,uuid,text,text,text,text,text,text) TO service_role;
