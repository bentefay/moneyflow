CREATE OR REPLACE FUNCTION public.append_vault_ops (
  p_vault_id           uuid,
  p_author_pubkey_hash text,
  p_ops                jsonb,
  p_key_version integer DEFAULT 1,
  p_delegation_id uuid DEFAULT NULL
)
  RETURNS SETOF uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF NOT public.lock_vault_write(p_vault_id, p_author_pubkey_hash, p_key_version, p_delegation_id) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_ops) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'invalid operation batch' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY SELECT public.store_vault_ops(p_vault_id, p_author_pubkey_hash, p_ops);
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) FROM PUBLIC, "anon", "authenticated";
