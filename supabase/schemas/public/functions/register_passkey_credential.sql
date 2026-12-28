CREATE OR REPLACE FUNCTION public.register_passkey_credential (
  p_pubkey_hash    text,
  p_credential_id  text,
  p_public_key     text,
  p_counter        bigint,
  p_transports     text[],
  p_aaguid         text,
  p_backed_up      boolean,
  p_device_type    text,
  p_wrapped_secret text,
  p_wrap_version   smallint,
  p_label          text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF p_pubkey_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'passkey registration denied' USING ERRCODE = '42501';
    END IF;

    -- A credential id is globally unique. Re-registering an existing one must never silently
    -- rebind it to another identity or overwrite another identity's wrapped secret.
    IF EXISTS (
        SELECT 1 FROM public.passkey_credentials
        WHERE credential_id = p_credential_id AND pubkey_hash <> p_pubkey_hash
    ) THEN
        RAISE EXCEPTION 'passkey registration denied' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.passkey_credentials (
        credential_id, pubkey_hash, public_key, counter, transports, aaguid,
        backed_up, device_type, wrapped_secret, wrap_version, label
    ) VALUES (
        p_credential_id, p_pubkey_hash, p_public_key, p_counter, COALESCE(p_transports, '{}'),
        p_aaguid, p_backed_up, p_device_type, p_wrapped_secret, p_wrap_version,
        COALESCE(p_label, '')
    )
    ON CONFLICT (credential_id) DO NOTHING;

    RETURN FOUND;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."register_passkey_credential"(text, text, text, bigint, text[], text, boolean, text, text, smallint, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."register_passkey_credential"(text, text, text, bigint, text[], text, boolean, text, text, smallint, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_passkey_credential"(text, text, text, bigint, text[], text, boolean, text, text, smallint, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."register_passkey_credential"(text, text, text, bigint, text[], text, boolean, text, text, smallint, text) FROM PUBLIC, "anon", "authenticated";
