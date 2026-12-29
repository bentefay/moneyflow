CREATE OR REPLACE FUNCTION public.read_passkey_credentials(p_pubkey_hash text)
RETURNS TABLE(credential_id text, label text, created_at timestamptz, last_used_at timestamptz,
    transports text[], backed_up boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
    SELECT c.credential_id, c.label, c.created_at, c.last_used_at, c.transports, c.backed_up
    FROM public.passkey_credentials c
    WHERE c.pubkey_hash = p_pubkey_hash
    ORDER BY c.created_at, c.credential_id;
$function$;

REVOKE ALL ON FUNCTION public.read_passkey_credentials(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_passkey_credentials(text) TO service_role;
