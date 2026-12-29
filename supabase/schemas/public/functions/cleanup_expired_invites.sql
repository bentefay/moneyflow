CREATE OR REPLACE FUNCTION public.cleanup_expired_invites()
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    DELETE FROM public.vault_invites WHERE expires_at < clock_timestamp();
$function$;

COMMENT ON FUNCTION "public"."cleanup_expired_invites"() IS 'Deletes expired vault invites. Run as postgres via pg_cron.';

REVOKE ALL ON FUNCTION "public"."cleanup_expired_invites"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."cleanup_expired_invites"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."cleanup_expired_invites"() FROM PUBLIC, "anon", "authenticated", "service_role";
