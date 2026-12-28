CREATE OR REPLACE FUNCTION public.accept_vault_invite (
  p_invite_pubkey       text,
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
DECLARE
    selected_invite public.vault_invites%ROWTYPE;
BEGIN
    SELECT * INTO selected_invite
    FROM public.vault_invites
    WHERE invite_pubkey = p_invite_pubkey
      AND expires_at >= clock_timestamp()
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    INSERT INTO public.vault_memberships (
        vault_id,
        pubkey_hash,
        encrypted_vault_key,
        role,
        enc_public_key
    ) VALUES (
        selected_invite.vault_id,
        p_pubkey_hash,
        p_encrypted_vault_key,
        selected_invite.role,
        p_enc_public_key
    );

    DELETE FROM public.vault_invites WHERE id = selected_invite.id;
    RETURN QUERY SELECT selected_invite.vault_id, selected_invite.role;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."accept_vault_invite"(text, text, text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."accept_vault_invite"(text, text, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."accept_vault_invite"(text, text, text, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."accept_vault_invite"(text, text, text, text) FROM PUBLIC, "anon", "authenticated";
