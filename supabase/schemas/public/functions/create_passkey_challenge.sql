CREATE OR REPLACE FUNCTION public.create_passkey_challenge (
  p_challenge   text,
  p_ceremony    text,
  p_ttl_seconds integer,
  p_pubkey_hash text    DEFAULT NULL::text
)
  RETURNS TABLE (
    challenge_id uuid,
    challenge    text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    created_id uuid;
BEGIN
    IF p_ceremony NOT IN ('registration', 'authentication')
        OR length(p_challenge) NOT BETWEEN 16 AND 256
        OR p_ttl_seconds NOT BETWEEN 30 AND 600
        OR (p_ceremony = 'registration' AND p_pubkey_hash IS NULL)
        OR (p_pubkey_hash IS NOT NULL AND p_pubkey_hash !~ '^[0-9a-f]{64}$')
    THEN
        RAISE EXCEPTION 'invalid passkey challenge request' USING ERRCODE = '22023';
    END IF;

    DELETE FROM public.passkey_challenges WHERE expires_at < clock_timestamp();

    INSERT INTO public.passkey_challenges (challenge, ceremony, pubkey_hash, expires_at)
    VALUES (
        p_challenge,
        p_ceremony,
        p_pubkey_hash,
        clock_timestamp() + make_interval(secs => p_ttl_seconds)
    )
    RETURNING id INTO created_id;

    RETURN QUERY SELECT created_id, p_challenge;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) TO "service_role";

COMMENT ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) IS 'Mints one short-lived single-use WebAuthn challenge.';

REVOKE ALL ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) FROM PUBLIC, "anon", "authenticated";
