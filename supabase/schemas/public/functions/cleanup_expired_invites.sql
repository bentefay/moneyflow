CREATE OR REPLACE FUNCTION public.cleanup_expired_invites()
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    DELETE FROM public.vault_invites WHERE expires_at < clock_timestamp();
$function$;

GRANT EXECUTE ON FUNCTION "public"."cleanup_expired_invites"() TO "service_role";

COMMENT ON FUNCTION "public"."cleanup_expired_invites"() IS 'Deletes expired vault invites. Run periodically via pg_cron or Edge Function.';

REVOKE ALL ON FUNCTION "public"."cleanup_expired_invites"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."cleanup_expired_invites"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."cleanup_expired_invites"() FROM PUBLIC, "anon", "authenticated";
