CREATE OR REPLACE FUNCTION public.read_passkey_for_authentication(p_credential_id text)
RETURNS TABLE(credential_id text, public_key text, counter bigint, transports text[],
    wrapped_secret text, wrap_version smallint, pubkey_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
    SELECT c.credential_id, c.public_key, c.counter, c.transports,
        c.wrapped_secret, c.wrap_version, c.pubkey_hash
    FROM public.passkey_credentials c
    WHERE c.credential_id = p_credential_id;
$function$;

REVOKE ALL ON FUNCTION public.read_passkey_for_authentication(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_passkey_for_authentication(text) TO service_role;
