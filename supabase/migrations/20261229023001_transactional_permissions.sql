SET local check_function_bodies = off;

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
        FOR SHARE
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

CREATE OR REPLACE FUNCTION public.invalidate_membership_sessions()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    DELETE FROM public.session_delegations WHERE vault_id = OLD.vault_id AND pubkey_hash = OLD.pubkey_hash;
    DELETE FROM public.realtime_grants WHERE vault_id = OLD.vault_id AND pubkey_hash = OLD.pubkey_hash;
    RETURN OLD;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."invalidate_membership_sessions"() FROM PUBLIC, "service_role", "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.realtime_topic_send_allowed (
  p_topic     text,
  p_extension text
)
  RETURNS boolean
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    claims jsonb := public.current_realtime_claims();
    claimed_vault_id text := claims ->> 'vault_id';
    claimed_purpose text := claims ->> 'realtime_purpose';
BEGIN
    IF claimed_vault_id IS NULL
        OR claimed_vault_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        OR p_topic <> claims ->> 'realtime_topic'
        OR claimed_purpose IS DISTINCT FROM 'presence'
        OR p_extension IS DISTINCT FROM 'presence'
    THEN
        RETURN false;
    END IF;

    RETURN public.realtime_grant_allows(claimed_vault_id::uuid, claimed_purpose);
END;
$function$;

CREATE OR REPLACE FUNCTION public.remove_vault_member (
  p_vault_id           uuid,
  p_owner_pubkey_hash  text,
  p_target_pubkey_hash text
)
  RETURNS TABLE (
    pubkey_hash    text,
    enc_public_key text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    PERFORM 1 FROM public.vaults WHERE id = p_vault_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND OR p_owner_pubkey_hash = p_target_pubkey_hash THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.vault_memberships m
        WHERE m.vault_id = p_vault_id AND m.pubkey_hash = p_owner_pubkey_hash
        AND m.role = 'owner' FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.vault_memberships m
        WHERE m.vault_id = p_vault_id AND m.pubkey_hash = p_target_pubkey_hash;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    RETURN QUERY SELECT m.pubkey_hash, m.enc_public_key FROM public.vault_memberships m
        WHERE m.vault_id = p_vault_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."remove_vault_member"(uuid, text, text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.save_vault_snapshot (
  p_vault_id       uuid,
  p_pubkey_hash    text,
  p_encrypted_data text,
  p_version_vector text,
  p_version        integer,
  p_hlc_timestamp  text,
  p_delegation_id  uuid    DEFAULT NULL::uuid
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    snapshot_id uuid;
BEGIN
    PERFORM 1 FROM public.vault_memberships m JOIN public.vaults v ON m.vault_id = v.id
        WHERE m.vault_id = p_vault_id AND m.pubkey_hash = p_pubkey_hash AND v.deleted_at IS NULL
        FOR SHARE OF m, v;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    IF p_delegation_id IS NOT NULL THEN
        PERFORM 1 FROM public.session_delegations d WHERE d.id = p_delegation_id
            AND d.pubkey_hash = p_pubkey_hash AND d.vault_id = p_vault_id
            AND d.expires_at > clock_timestamp() FOR SHARE;
        IF NOT FOUND THEN
            RETURN NULL;
        END IF;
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

REVOKE ALL ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE TRIGGER invalidate_membership_sessions
  AFTER DELETE OR UPDATE OF encrypted_vault_key, ROLE, enc_public_key ON public.vault_memberships
  FOR EACH ROW
  EXECUTE FUNCTION public.invalidate_membership_sessions();

REVOKE ALL ON FUNCTION "public"."invalidate_membership_sessions"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."invalidate_membership_sessions"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."remove_vault_member"(uuid, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."remove_vault_member"(uuid, text, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."remove_vault_member"(uuid, text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid) TO "service_role";

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "service_role";

GRANT SELECT ON TABLE "public"."vault_snapshots" TO "service_role";
