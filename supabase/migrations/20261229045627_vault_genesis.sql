SET local check_function_bodies = off;

REVOKE ALL ON FUNCTION "public"."create_vault_for_owner"(text, text, text) FROM "service_role";

ALTER TABLE "public"."vaults"
  ADD COLUMN "genesis_op_id" uuid;

CREATE OR REPLACE FUNCTION public.create_vault_with_genesis (
  p_owner_pubkey_hash   text,
  p_encrypted_vault_key text,
  p_enc_public_key      text,
  p_operation_id        uuid,
  p_encrypted_data      text,
  p_version_vector      text
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    created_vault_id uuid;
    inserted_op_id uuid;
BEGIN
    IF p_operation_id IS NULL OR COALESCE(length(p_encrypted_data), 0) = 0
        OR COALESCE(length(p_version_vector), 0) = 0 THEN
        RAISE EXCEPTION 'missing initial operation' USING ERRCODE = '22023';
    END IF;

    created_vault_id := public.create_vault_for_owner(
        p_owner_pubkey_hash, p_encrypted_vault_key, p_enc_public_key
    );
    -- A duplicate ID must abort the whole transaction, even when the ciphertext matches.
    INSERT INTO public.vault_ops (id, vault_id, author_pubkey_hash, encrypted_data, version_vector)
        VALUES (p_operation_id, created_vault_id, p_owner_pubkey_hash, p_encrypted_data, p_version_vector)
        RETURNING id INTO inserted_op_id;
    UPDATE public.vaults SET genesis_op_id = inserted_op_id WHERE id = created_vault_id;
    RETURN created_vault_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text) FROM PUBLIC, "anon", "authenticated";

COMMENT ON COLUMN "public"."vaults"."genesis_op_id" IS 'Immutable first operation recorded at creation. NULL for vaults whose complete operation history is unknown.';

REVOKE ALL ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text) TO "service_role";
