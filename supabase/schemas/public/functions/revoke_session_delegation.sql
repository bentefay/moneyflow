CREATE OR REPLACE FUNCTION public.revoke_session_delegation(p_delegation_id uuid, p_pubkey_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    -- Removing the parent also removes every Realtime grant it minted.
    DELETE FROM public.session_delegations WHERE id = p_delegation_id AND pubkey_hash = p_pubkey_hash;
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.revoke_session_delegation(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_session_delegation(uuid,text) TO service_role;
