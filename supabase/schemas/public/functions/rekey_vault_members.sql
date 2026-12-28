CREATE OR REPLACE FUNCTION public.rekey_vault_members (
  p_vault_id          uuid,
  p_owner_pubkey_hash text,
  p_member_keys       jsonb
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    membership_count integer;
BEGIN
    IF jsonb_typeof(p_member_keys) <> 'array' OR jsonb_array_length(p_member_keys) = 0 THEN
        RETURN false;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.vault_memberships
        WHERE vault_id = p_vault_id
          AND pubkey_hash = p_owner_pubkey_hash
          AND role = 'owner'
    ) THEN
        RETURN false;
    END IF;

    SELECT count(*) INTO membership_count
    FROM public.vault_memberships WHERE vault_id = p_vault_id;

    IF membership_count <> jsonb_array_length(p_member_keys)
        OR EXISTS (
            SELECT key.pubkey_hash
            FROM jsonb_to_recordset(p_member_keys) AS key(pubkey_hash text, encrypted_vault_key text)
            GROUP BY key.pubkey_hash
            HAVING count(*) <> 1
        )
        OR EXISTS (
            SELECT 1
            FROM jsonb_to_recordset(p_member_keys) AS key(pubkey_hash text, encrypted_vault_key text)
            LEFT JOIN public.vault_memberships membership
              ON membership.vault_id = p_vault_id
             AND membership.pubkey_hash = key.pubkey_hash
            WHERE membership.id IS NULL OR key.encrypted_vault_key IS NULL OR key.encrypted_vault_key = ''
        )
    THEN
        RETURN false;
    END IF;

    UPDATE public.vault_memberships membership
    SET encrypted_vault_key = key.encrypted_vault_key
    FROM jsonb_to_recordset(p_member_keys) AS key(pubkey_hash text, encrypted_vault_key text)
    WHERE membership.vault_id = p_vault_id
      AND membership.pubkey_hash = key.pubkey_hash;

    RETURN true;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."rekey_vault_members"(uuid, text, jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."rekey_vault_members"(uuid, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."rekey_vault_members"(uuid, text, jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."rekey_vault_members"(uuid, text, jsonb) FROM PUBLIC, "anon", "authenticated";
