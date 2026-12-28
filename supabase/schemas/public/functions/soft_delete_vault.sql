CREATE OR REPLACE FUNCTION public.soft_delete_vault (
  p_vault_id          uuid,
  p_owner_pubkey_hash text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.vault_memberships
        WHERE vault_id = p_vault_id
          AND pubkey_hash = p_owner_pubkey_hash
          AND role = 'owner'
    ) THEN
        RETURN false;
    END IF;

    UPDATE public.vaults
    SET deleted_at = clock_timestamp()
    WHERE id = p_vault_id AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    DELETE FROM public.vault_invites WHERE vault_id = p_vault_id;
    DELETE FROM public.vault_memberships WHERE vault_id = p_vault_id;
    RETURN true;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."soft_delete_vault"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."soft_delete_vault"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."soft_delete_vault"(uuid, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."soft_delete_vault"(uuid, text) FROM PUBLIC, "anon", "authenticated";
