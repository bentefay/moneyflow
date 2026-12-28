CREATE OR REPLACE FUNCTION public.revoke_passkey_credential (
  p_pubkey_hash   text,
  p_credential_id text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    DELETE FROM public.passkey_credentials
    WHERE credential_id = p_credential_id
      AND pubkey_hash = p_pubkey_hash;

    RETURN FOUND;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."revoke_passkey_credential"(text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_passkey_credential"(text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_passkey_credential"(text, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."revoke_passkey_credential"(text, text) FROM PUBLIC, "anon", "authenticated";
