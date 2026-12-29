SET local check_function_bodies = off;

REVOKE ALL ON FUNCTION "public"."rekey_vault_members"(uuid, text, jsonb) FROM "service_role";

DROP FUNCTION "public"."append_vault_ops"(uuid, text, jsonb);

DROP FUNCTION "public"."create_session_delegation"(text, uuid, text, text);

DROP FUNCTION "public"."remove_vault_member"(uuid, text, text);

DROP FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid);

ALTER TABLE "public"."vaults"
  ADD COLUMN "key_version" integer NOT NULL DEFAULT 1;

ALTER TABLE "public"."vaults"
  ADD COLUMN "key_history" jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.append_vault_ops (
  p_vault_id           uuid,
  p_author_pubkey_hash text,
  p_ops                jsonb,
  p_key_version        integer DEFAULT 1,
  p_delegation_id      uuid    DEFAULT NULL::uuid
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

REVOKE ALL ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.create_session_delegation (
  p_pubkey_hash         text,
  p_vault_id            uuid,
  p_session_pubkey_hash text,
  p_encrypted_vault_key text,
  p_key_version         integer DEFAULT 1
)
  RETURNS TABLE (
    delegation_id uuid,
    expires_at    timestamp with time zone
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF NOT public.lock_vault_write(p_vault_id, p_pubkey_hash, p_key_version, NULL) THEN
        RETURN;
    END IF;
    DELETE FROM public.session_delegations d WHERE d.vault_id = p_vault_id
        AND d.pubkey_hash = p_pubkey_hash AND d.expires_at <= clock_timestamp();

    RETURN QUERY INSERT INTO public.session_delegations AS d
        (vault_id, pubkey_hash, session_pubkey_hash, encrypted_vault_key)
        VALUES (p_vault_id, p_pubkey_hash, p_session_pubkey_hash, p_encrypted_vault_key)
        RETURNING d.id, d.expires_at;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.lock_vault_write (
  p_vault_id      uuid,
  p_pubkey_hash   text,
  p_key_version   integer,
  p_delegation_id uuid
)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
DECLARE
    current_version integer;
BEGIN
    SELECT key_version INTO current_version FROM public.vaults
        WHERE id = p_vault_id AND deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    PERFORM 1 FROM public.vault_memberships
        WHERE vault_id = p_vault_id AND pubkey_hash = p_pubkey_hash FOR SHARE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    IF p_key_version IS DISTINCT FROM current_version THEN
        RAISE EXCEPTION 'vault key changed' USING ERRCODE = 'PT409';
    END IF;
    IF p_delegation_id IS NOT NULL THEN
        PERFORM 1 FROM public.session_delegations d WHERE d.id = p_delegation_id
            AND d.pubkey_hash = p_pubkey_hash AND d.vault_id = p_vault_id
            AND d.expires_at > clock_timestamp() FOR SHARE;
        RETURN FOUND;
    END IF;
    RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."lock_vault_write"(uuid, text, integer, uuid) FROM PUBLIC, "service_role", "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.remove_vault_member (
  p_vault_id                     uuid,
  p_owner_pubkey_hash            text,
  p_target_pubkey_hash           text,
  p_expected_key_version         integer,
  p_encrypted_previous_vault_key text,
  p_member_keys                  jsonb
)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    current_version integer;
BEGIN
    -- Lock before checking the roster so concurrent acceptance cannot miss its new wrapper.
    SELECT key_version INTO current_version FROM public.vaults
        WHERE id = p_vault_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND OR p_owner_pubkey_hash = p_target_pubkey_hash THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.vault_memberships m WHERE m.vault_id = p_vault_id FOR UPDATE;
    IF NOT EXISTS (SELECT FROM public.vault_memberships WHERE vault_id = p_vault_id
        AND pubkey_hash = p_owner_pubkey_hash AND role = 'owner') THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    IF p_expected_key_version IS DISTINCT FROM current_version OR
        COALESCE(length(p_encrypted_previous_vault_key), 0) NOT BETWEEN 1 AND 4096 OR
        jsonb_typeof(p_member_keys) IS DISTINCT FROM 'array'
    THEN
        RAISE EXCEPTION 'vault key changed' USING ERRCODE = 'PT409';
    END IF;

    DELETE FROM public.vault_memberships WHERE vault_id = p_vault_id AND pubkey_hash = p_target_pubkey_hash;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    IF NOT public.rekey_vault_members(p_vault_id, p_owner_pubkey_hash, p_member_keys) THEN
        RAISE EXCEPTION 'vault roster changed' USING ERRCODE = 'PT409';
    END IF;
    DELETE FROM public.vault_invites WHERE vault_id = p_vault_id;
    UPDATE public.vaults SET key_version = current_version + 1,
        key_history = jsonb_build_array(jsonb_build_object('version', current_version + 1,
            'encryptedPreviousVaultKey', p_encrypted_previous_vault_key)) || key_history
        WHERE id = p_vault_id;
    RETURN current_version + 1;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."remove_vault_member"(uuid, text, text, integer, text, jsonb) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.save_vault_snapshot (
  p_vault_id       uuid,
  p_pubkey_hash    text,
  p_encrypted_data text,
  p_version_vector text,
  p_version        integer,
  p_hlc_timestamp  text,
  p_delegation_id  uuid    DEFAULT NULL::uuid,
  p_key_version    integer DEFAULT 1
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    snapshot_id uuid;
BEGIN
    IF NOT public.lock_vault_write(p_vault_id, p_pubkey_hash, p_key_version, p_delegation_id) THEN
        RETURN NULL;
    END IF;
    INSERT INTO public.vault_snapshots (vault_id, encrypted_data, version_vector, version, hlc_timestamp)
    VALUES (p_vault_id, p_encrypted_data, p_version_vector, p_version, p_hlc_timestamp)
    ON CONFLICT (vault_id) DO UPDATE SET
        encrypted_data = EXCLUDED.encrypted_data, version_vector = EXCLUDED.version_vector,
        version = EXCLUDED.version, hlc_timestamp = EXCLUDED.hlc_timestamp, updated_at = clock_timestamp()
    RETURNING id INTO snapshot_id;
    RETURN snapshot_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid, integer) FROM PUBLIC, "anon", "authenticated";

REVOKE ALL ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."lock_vault_write"(uuid, text, integer, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."lock_vault_write"(uuid, text, integer, uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."remove_vault_member"(uuid, text, text, integer, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."remove_vault_member"(uuid, text, text, integer, text, jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."remove_vault_member"(uuid, text, text, integer, text, jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid, integer) TO "service_role";
