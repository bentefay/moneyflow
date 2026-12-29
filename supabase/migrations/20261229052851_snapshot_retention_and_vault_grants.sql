SET local check_function_bodies = off;

REVOKE ALL ON TABLE "public"."vault_updates" FROM "service_role";

CREATE OR REPLACE FUNCTION public.archive_vault_snapshot()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    -- The current snapshot row serializes replacements. If a client restores a prior
    -- ciphertext, remove that copy before archiving its predecessor.
    DELETE FROM public.vault_snapshot_history h
        WHERE h.vault_id = OLD.vault_id AND h.encrypted_data = NEW.encrypted_data;

    INSERT INTO public.vault_snapshot_history (vault_id, encrypted_data, version_vector)
        VALUES (OLD.vault_id, OLD.encrypted_data, OLD.version_vector);

    DELETE FROM public.vault_snapshot_history h WHERE h.id IN (
        SELECT id FROM public.vault_snapshot_history
        WHERE vault_id = OLD.vault_id ORDER BY id DESC OFFSET 4
    );
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.leave_vault (
  p_vault_id    uuid,
  p_pubkey_hash text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    -- Follow the same lock order as rotation and invitation acceptance.
    PERFORM 1 FROM public.vaults WHERE id = p_vault_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    DELETE FROM public.vault_memberships
        WHERE vault_id = p_vault_id AND pubkey_hash = p_pubkey_hash AND role = 'member';
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."leave_vault"(uuid, text) FROM PUBLIC, "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."leave_vault"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."leave_vault"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."leave_vault"(uuid, text) TO "service_role";

REVOKE ALL ON TABLE "public"."vault_memberships" FROM "service_role";

GRANT SELECT ON TABLE "public"."vault_memberships" TO "service_role";

REVOKE ALL ON TABLE "public"."vault_ops" FROM "service_role";

GRANT SELECT ON TABLE "public"."vault_ops" TO "service_role";

REVOKE ALL ON TABLE "public"."vaults" FROM "service_role";

GRANT SELECT ON TABLE "public"."vaults" TO "service_role";
