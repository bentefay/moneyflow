SET local check_function_bodies = off;

DROP FUNCTION "public"."accept_vault_invite"(text, text, text, text);

ALTER TABLE "public"."vault_invites"
  ADD COLUMN "redemption_pubkey" text;

CREATE OR REPLACE FUNCTION public.accept_vault_invite (
  p_invite_id           uuid,
  p_vault_id            uuid,
  p_role                text,
  p_invite_pubkey       text,
  p_redemption_pubkey   text,
  p_pubkey_hash         text,
  p_encrypted_vault_key text,
  p_enc_public_key      text
)
  RETURNS TABLE (
    vault_id uuid,
    role     text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    PERFORM 1 FROM public.vaults WHERE id = p_vault_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    -- The service verified the detached proof. Match every signed invite field under lock.
    PERFORM 1 FROM public.vault_invites i
        JOIN public.vault_memberships m ON m.vault_id = i.vault_id AND m.pubkey_hash = i.created_by
        WHERE i.id = p_invite_id AND i.vault_id = p_vault_id AND i.role = p_role
          AND i.invite_pubkey = p_invite_pubkey AND i.redemption_pubkey = p_redemption_pubkey
          AND m.role = 'owner'
        FOR SHARE OF m FOR UPDATE OF i;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    DELETE FROM public.vault_invites i WHERE i.id = p_invite_id AND i.expires_at > clock_timestamp();
    IF NOT FOUND THEN
        RETURN;
    END IF;
    INSERT INTO public.vault_memberships (vault_id, pubkey_hash, encrypted_vault_key, role, enc_public_key)
        VALUES (p_vault_id, p_pubkey_hash, p_encrypted_vault_key, p_role, p_enc_public_key);
    RETURN QUERY SELECT p_vault_id, p_role;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."accept_vault_invite"(uuid, uuid, text, text, text, text, text, text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.create_vault_invite (
  p_vault_id            uuid,
  p_owner_pubkey_hash   text,
  p_invite_pubkey       text,
  p_redemption_pubkey   text,
  p_encrypted_vault_key text,
  p_role                text,
  p_expiry_hours        integer,
  p_confirm_owner       boolean,
  p_key_version         integer
)
  RETURNS TABLE (
    id         uuid,
    expires_at timestamp with time zone
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    PERFORM 1 FROM public.vaults v WHERE v.id = p_vault_id AND v.deleted_at IS NULL AND v.key_version = p_key_version FOR SHARE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    IF p_role = 'owner' AND p_confirm_owner IS NOT TRUE
        OR p_expiry_hours NOT BETWEEN 1 AND 168
        OR p_redemption_pubkey IS NULL OR length(p_redemption_pubkey) <> 44
    THEN
        RETURN;
    END IF;
    PERFORM 1 FROM public.vault_memberships m
        WHERE m.vault_id = p_vault_id AND m.pubkey_hash = p_owner_pubkey_hash AND m.role = 'owner' FOR SHARE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    RETURN QUERY INSERT INTO public.vault_invites AS i (
        vault_id, created_by, invite_pubkey, redemption_pubkey, encrypted_vault_key, role, expires_at
    ) VALUES (
        p_vault_id, p_owner_pubkey_hash, p_invite_pubkey, p_redemption_pubkey, p_encrypted_vault_key,
        p_role, clock_timestamp() + make_interval(hours => p_expiry_hours)
    ) RETURNING i.id, i.expires_at;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."create_vault_invite"(uuid, text, text, text, text, text, integer, boolean, integer) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.lookup_vault_invite (
  p_invite_pubkey text
)
  RETURNS TABLE (
    id                  uuid,
    vault_id            uuid,
    encrypted_vault_key text,
    role                text,
    expires_at          timestamp with time zone,
    sender_key          text
  )
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT i.id, i.vault_id, i.encrypted_vault_key, i.role, i.expires_at, m.enc_public_key
    FROM public.vault_invites i JOIN public.vault_memberships m
      ON m.vault_id = i.vault_id AND m.pubkey_hash = i.created_by
    JOIN public.vaults v ON v.id = i.vault_id
    WHERE i.invite_pubkey = p_invite_pubkey AND i.redemption_pubkey IS NOT NULL
      AND i.expires_at > clock_timestamp() AND v.deleted_at IS NULL
      AND m.role = 'owner' AND m.enc_public_key IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION "public"."lookup_vault_invite"(text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.revoke_vault_invite (
  p_invite_id         uuid,
  p_owner_pubkey_hash text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    PERFORM 1 FROM public.vault_invites i JOIN public.vault_memberships m ON m.vault_id = i.vault_id
        WHERE i.id = p_invite_id AND m.pubkey_hash = p_owner_pubkey_hash AND m.role = 'owner'
        FOR SHARE OF m;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    DELETE FROM public.vault_invites i WHERE i.id = p_invite_id;
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."revoke_vault_invite"(uuid, text) FROM PUBLIC, "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."accept_vault_invite"(uuid, uuid, text, text, text, text, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."accept_vault_invite"(uuid, uuid, text, text, text, text, text, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."accept_vault_invite"(uuid, uuid, text, text, text, text, text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."create_vault_invite"(uuid, text, text, text, text, text, integer, boolean, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_invite"(uuid, text, text, text, text, text, integer, boolean, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_invite"(uuid, text, text, text, text, text, integer, boolean, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."lookup_vault_invite"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."lookup_vault_invite"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."lookup_vault_invite"(text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_vault_invite"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_vault_invite"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_vault_invite"(uuid, text) TO "service_role";

REVOKE ALL ON TABLE "public"."vault_invites" FROM "service_role";

GRANT SELECT ON TABLE "public"."vault_invites" TO "service_role";
