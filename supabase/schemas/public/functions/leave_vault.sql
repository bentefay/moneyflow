CREATE OR REPLACE FUNCTION public.leave_vault(p_vault_id uuid, p_pubkey_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    -- Follow the same lock order as rotation and invitation acceptance.
    PERFORM 1 FROM public.vaults WHERE id = p_vault_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    DELETE FROM public.vault_memberships
        WHERE vault_id = p_vault_id AND pubkey_hash = p_pubkey_hash AND role = 'member';
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.leave_vault(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leave_vault(uuid,text) TO service_role;
