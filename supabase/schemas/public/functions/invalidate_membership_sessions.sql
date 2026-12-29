CREATE OR REPLACE FUNCTION public.invalidate_membership_sessions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    DELETE FROM public.session_delegations WHERE vault_id = OLD.vault_id AND pubkey_hash = OLD.pubkey_hash;
    DELETE FROM public.realtime_grants WHERE vault_id = OLD.vault_id AND pubkey_hash = OLD.pubkey_hash;
    RETURN OLD;
END;
$function$;
REVOKE ALL ON FUNCTION public.invalidate_membership_sessions() FROM PUBLIC, anon, authenticated, service_role;
