CREATE OR REPLACE FUNCTION public.current_realtime_claims()
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
    SELECT COALESCE(
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb,
        '{}'::jsonb
    );
$function$;

REVOKE ALL ON FUNCTION "public"."current_realtime_claims"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."current_realtime_claims"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."current_realtime_claims"() FROM PUBLIC, "service_role", "anon", "authenticated";
