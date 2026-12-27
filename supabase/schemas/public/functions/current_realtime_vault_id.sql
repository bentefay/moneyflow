CREATE OR REPLACE FUNCTION public.current_realtime_vault_id()
  RETURNS uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT nullif(public.current_realtime_claims() ->> 'vault_id', '')::uuid;
$function$;

GRANT EXECUTE ON FUNCTION "public"."current_realtime_vault_id"() TO "authenticated";

REVOKE ALL ON FUNCTION "public"."current_realtime_vault_id"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."current_realtime_vault_id"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."current_realtime_vault_id"() FROM PUBLIC, "service_role", "anon";
