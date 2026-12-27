CREATE OR REPLACE FUNCTION public.claim_request_nonce (
  p_pubkey_hash          text,
  p_nonce                text,
  p_request_timestamp_ms bigint
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    inserted_count integer;
BEGIN
    IF p_pubkey_hash !~ '^[0-9a-f]{64}$'
        OR length(p_nonce) NOT BETWEEN 40 AND 64
        OR abs((extract(epoch FROM clock_timestamp()) * 1000)::bigint - p_request_timestamp_ms) > 300000
    THEN
        RETURN false;
    END IF;

    DELETE FROM public.request_nonces WHERE expires_at < clock_timestamp();

    INSERT INTO public.request_nonces (pubkey_hash, nonce, request_timestamp_ms, expires_at)
    VALUES (
        p_pubkey_hash,
        p_nonce,
        p_request_timestamp_ms,
        to_timestamp(p_request_timestamp_ms / 1000.0) + interval '6 minutes'
    )
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS inserted_count = ROW_COUNT;
    RETURN inserted_count = 1;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) TO "service_role";

COMMENT ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) IS 'Atomically accepts one fresh nonce for a server-verified Ed25519 public-key hash.';

REVOKE ALL ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) TO "postgres";

REVOKE ALL ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) FROM PUBLIC, "anon", "authenticated";
