CREATE OR REPLACE FUNCTION public.revoke_vault_invite(p_invite_id uuid, p_owner_pubkey_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    PERFORM 1 FROM public.vault_invites i JOIN public.vault_memberships m ON m.vault_id = i.vault_id
        WHERE i.id = p_invite_id AND m.pubkey_hash = p_owner_pubkey_hash AND m.role = 'owner'
        FOR SHARE OF m;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    DELETE FROM public.vault_invites i WHERE i.id = p_invite_id;
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.revoke_vault_invite(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_vault_invite(uuid,text) TO service_role;
