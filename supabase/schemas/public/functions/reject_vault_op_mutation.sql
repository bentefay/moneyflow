CREATE OR REPLACE FUNCTION public.reject_vault_op_mutation()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
    RAISE EXCEPTION 'vault_updates is append-only';
END;
$function$;

REVOKE ALL ON FUNCTION "public"."reject_vault_op_mutation"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."reject_vault_op_mutation"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."reject_vault_op_mutation"() FROM PUBLIC, "service_role", "anon", "authenticated";
