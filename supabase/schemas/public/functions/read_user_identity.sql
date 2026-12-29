CREATE OR REPLACE FUNCTION public.read_user_identity(p_pubkey_hash text)
RETURNS TABLE(updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
    SELECT u.updated_at FROM public.user_data u WHERE u.pubkey_hash = p_pubkey_hash;
$function$;

REVOKE ALL ON FUNCTION public.read_user_identity(text) FROM PUBLIC, anon, authenticated, service_role;
