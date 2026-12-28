CREATE OR REPLACE FUNCTION public.realtime_topic_send_allowed (
  p_topic     text,
  p_extension text
)
  RETURNS boolean
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    claims jsonb := public.current_realtime_claims();
    claimed_vault_id text := claims ->> 'vault_id';
    claimed_purpose text := claims ->> 'realtime_purpose';
BEGIN
    IF claimed_vault_id IS NULL
        OR claimed_vault_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        OR p_topic <> claims ->> 'realtime_topic'
        OR NOT (
            (claimed_purpose = 'sync' AND p_extension = 'broadcast')
            OR (claimed_purpose = 'presence' AND p_extension = 'presence')
        )
    THEN
        RETURN false;
    END IF;

    RETURN public.realtime_grant_allows(claimed_vault_id::uuid, claimed_purpose);
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."realtime_topic_send_allowed"(text, text) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."realtime_topic_send_allowed"(text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."realtime_topic_send_allowed"(text, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."realtime_topic_send_allowed"(text, text) FROM PUBLIC, "service_role", "anon";
