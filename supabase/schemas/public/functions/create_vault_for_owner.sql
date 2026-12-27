CREATE OR REPLACE FUNCTION public.create_vault_for_owner (
  p_owner_pubkey_hash   text,
  p_encrypted_vault_key text,
  p_enc_public_key      text
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    created_vault_id uuid;
BEGIN
    INSERT INTO public.vaults DEFAULT VALUES RETURNING id INTO created_vault_id;
    INSERT INTO public.vault_memberships (
        vault_id,
        pubkey_hash,
        encrypted_vault_key,
        role,
        enc_public_key
    ) VALUES (
        created_vault_id,
        p_owner_pubkey_hash,
        p_encrypted_vault_key,
        'owner',
        p_enc_public_key
    );
    RETURN created_vault_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."create_vault_for_owner"(text, text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."create_vault_for_owner"(text, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_for_owner"(text, text, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."create_vault_for_owner"(text, text, text) FROM PUBLIC, "anon", "authenticated";
