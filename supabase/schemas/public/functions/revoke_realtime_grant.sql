CREATE OR REPLACE FUNCTION public.revoke_realtime_grant (
  p_pubkey_hash text,
  p_vault_id    uuid,
  p_purpose     text,
  p_grant_id    uuid
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    UPDATE public.realtime_grants
    SET revoked_at = COALESCE(revoked_at, clock_timestamp())
    WHERE id = p_grant_id
      AND vault_id = p_vault_id
      AND pubkey_hash = p_pubkey_hash
      AND purpose = p_purpose;
    RETURN FOUND;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."revoke_realtime_grant"(text, uuid, text, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_realtime_grant"(text, uuid, text, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_realtime_grant"(text, uuid, text, uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."revoke_realtime_grant"(text, uuid, text, uuid) FROM PUBLIC, "anon", "authenticated";
