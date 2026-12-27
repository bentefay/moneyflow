CREATE OR REPLACE FUNCTION public.append_vault_ops (
  p_vault_id           uuid,
  p_author_pubkey_hash text,
  p_ops                jsonb
)
  RETURNS SETOF uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.vault_memberships
        WHERE vault_id = p_vault_id AND pubkey_hash = p_author_pubkey_hash
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_ops) <> 'array' THEN
        RAISE EXCEPTION 'invalid operation batch' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_to_recordset(p_ops) AS incoming(
            id uuid,
            encrypted_data text,
            version_vector text
        )
        JOIN public.vault_ops existing ON existing.id = incoming.id
        WHERE existing.vault_id <> p_vault_id
           OR existing.author_pubkey_hash <> p_author_pubkey_hash
           OR existing.encrypted_data <> incoming.encrypted_data
           OR existing.version_vector <> incoming.version_vector
    ) THEN
        RAISE EXCEPTION 'operation identity conflict' USING ERRCODE = '23505';
    END IF;

    RETURN QUERY
    INSERT INTO public.vault_ops (
        id, vault_id, encrypted_data, version_vector, author_pubkey_hash
    )
    SELECT
        incoming.id,
        p_vault_id,
        incoming.encrypted_data,
        incoming.version_vector,
        p_author_pubkey_hash
    FROM jsonb_to_recordset(p_ops) AS incoming(
        id uuid,
        encrypted_data text,
        version_vector text
    )
    ON CONFLICT (id) DO NOTHING
    RETURNING vault_ops.id;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb) FROM PUBLIC, "anon", "authenticated";
