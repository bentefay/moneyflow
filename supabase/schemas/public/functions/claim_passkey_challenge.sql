CREATE OR REPLACE FUNCTION public.claim_passkey_challenge (
  p_challenge_id uuid,
  p_ceremony     text
)
  RETURNS TABLE (
    challenge   text,
    pubkey_hash text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    RETURN QUERY
    DELETE FROM public.passkey_challenges
    WHERE id = p_challenge_id
      AND ceremony = p_ceremony
      AND expires_at >= clock_timestamp()
    RETURNING passkey_challenges.challenge, passkey_challenges.pubkey_hash;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) TO "service_role";

COMMENT ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) IS 'Consumes a challenge exactly once. Returns no rows for a replayed, expired or wrong-ceremony id.';

REVOKE ALL ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) FROM PUBLIC, "anon", "authenticated";
