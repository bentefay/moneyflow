CREATE OR REPLACE FUNCTION public.record_passkey_authentication (
  p_credential_id text,
  p_counter       bigint
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    UPDATE public.passkey_credentials
    SET counter = GREATEST(counter, p_counter),
        last_used_at = clock_timestamp()
    WHERE credential_id = p_credential_id;

    RETURN FOUND;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."record_passkey_authentication"(text, bigint) TO "service_role";

REVOKE ALL ON FUNCTION "public"."record_passkey_authentication"(text, bigint) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."record_passkey_authentication"(text, bigint) TO "postgres";

REVOKE ALL ON FUNCTION "public"."record_passkey_authentication"(text, bigint) FROM PUBLIC, "anon", "authenticated";
