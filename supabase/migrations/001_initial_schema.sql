-- Initial MoneyFlow schema, consolidated from the pre-release migrations 005 through 011.
-- Generated from their final PostgreSQL 17 schema, with platform-owned Realtime policies and
-- publication membership retained explicitly below. Existing installations must reconcile their
-- schema and migration history before adopting this baseline; do not replay it over live tables.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_graphql WITH SCHEMA graphql;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;

--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--



--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: accept_vault_invite(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.accept_vault_invite(p_invite_pubkey text, p_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text) RETURNS TABLE(vault_id uuid, role text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: append_vault_ops(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.append_vault_ops(p_vault_id uuid, p_author_pubkey_hash text, p_ops jsonb) RETURNS SETOF uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.vault_memberships
        WHERE vault_id = p_vault_id AND pubkey_hash = p_author_pubkey_hash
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
$$;


--
-- Name: claim_passkey_challenge(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_passkey_challenge(p_challenge_id uuid, p_ceremony text) RETURNS TABLE(challenge text, pubkey_hash text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    RETURN QUERY
    DELETE FROM public.passkey_challenges
    WHERE id = p_challenge_id
      AND ceremony = p_ceremony
      AND expires_at >= clock_timestamp()
    RETURNING passkey_challenges.challenge, passkey_challenges.pubkey_hash;
END;
$$;


--
-- Name: FUNCTION claim_passkey_challenge(p_challenge_id uuid, p_ceremony text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.claim_passkey_challenge(p_challenge_id uuid, p_ceremony text) IS 'Consumes a challenge exactly once. Returns no rows for a replayed, expired or wrong-ceremony id.';


--
-- Name: claim_request_nonce(text, text, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_request_nonce(p_pubkey_hash text, p_nonce text, p_request_timestamp_ms bigint) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
    inserted_count integer;
BEGIN
    IF p_pubkey_hash !~ '^[0-9a-f]{64}$'
        OR length(p_nonce) NOT BETWEEN 40 AND 64
        OR abs((extract(epoch FROM clock_timestamp()) * 1000)::bigint - p_request_timestamp_ms) > 300000
    THEN
        RETURN false;
    END IF;

    DELETE FROM public.request_nonces WHERE expires_at < clock_timestamp();

    INSERT INTO public.request_nonces (pubkey_hash, nonce, request_timestamp_ms, expires_at)
    VALUES (
        p_pubkey_hash,
        p_nonce,
        p_request_timestamp_ms,
        to_timestamp(p_request_timestamp_ms / 1000.0) + interval '6 minutes'
    )
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS inserted_count = ROW_COUNT;
    RETURN inserted_count = 1;
END;
$_$;


--
-- Name: FUNCTION claim_request_nonce(p_pubkey_hash text, p_nonce text, p_request_timestamp_ms bigint); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.claim_request_nonce(p_pubkey_hash text, p_nonce text, p_request_timestamp_ms bigint) IS 'Atomically accepts one fresh nonce for a server-verified Ed25519 public-key hash.';


--
-- Name: cleanup_expired_invites(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cleanup_expired_invites() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
    DELETE FROM public.vault_invites WHERE expires_at < clock_timestamp();
$$;


--
-- Name: FUNCTION cleanup_expired_invites(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.cleanup_expired_invites() IS 'Deletes expired vault invites. Run periodically via pg_cron or Edge Function.';


--
-- Name: create_passkey_challenge(text, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_passkey_challenge(p_challenge text, p_ceremony text, p_ttl_seconds integer, p_pubkey_hash text DEFAULT NULL::text) RETURNS TABLE(challenge_id uuid, challenge text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
    created_id uuid;
BEGIN
    IF p_ceremony NOT IN ('registration', 'authentication')
        OR length(p_challenge) NOT BETWEEN 16 AND 256
        OR p_ttl_seconds NOT BETWEEN 30 AND 600
        OR (p_ceremony = 'registration' AND p_pubkey_hash IS NULL)
        OR (p_pubkey_hash IS NOT NULL AND p_pubkey_hash !~ '^[0-9a-f]{64}$')
    THEN
        RAISE EXCEPTION 'invalid passkey challenge request' USING ERRCODE = '22023';
    END IF;

    DELETE FROM public.passkey_challenges WHERE expires_at < clock_timestamp();

    INSERT INTO public.passkey_challenges (challenge, ceremony, pubkey_hash, expires_at)
    VALUES (
        p_challenge,
        p_ceremony,
        p_pubkey_hash,
        clock_timestamp() + make_interval(secs => p_ttl_seconds)
    )
    RETURNING id INTO created_id;

    RETURN QUERY SELECT created_id, p_challenge;
END;
$_$;


--
-- Name: FUNCTION create_passkey_challenge(p_challenge text, p_ceremony text, p_ttl_seconds integer, p_pubkey_hash text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.create_passkey_challenge(p_challenge text, p_ceremony text, p_ttl_seconds integer, p_pubkey_hash text) IS 'Mints one short-lived single-use WebAuthn challenge.';


--
-- Name: create_vault_for_owner(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_vault_for_owner(p_owner_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: current_realtime_claims(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_realtime_claims() RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
    SELECT COALESCE(
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb,
        '{}'::jsonb
    );
$$;


--
-- Name: current_realtime_vault_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_realtime_vault_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT nullif(public.current_realtime_claims() ->> 'vault_id', '')::uuid;
$$;


--
-- Name: realtime_grant_allows(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realtime_grant_allows(p_vault_id uuid, p_purpose text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.realtime_grants grant_row
        JOIN public.vault_memberships membership
          ON membership.vault_id = grant_row.vault_id
         AND membership.pubkey_hash = grant_row.pubkey_hash
         AND membership.role = grant_row.vault_role
        JOIN public.vaults vault ON vault.id = grant_row.vault_id
        CROSS JOIN LATERAL public.current_realtime_claims() claims
        WHERE grant_row.id::text = claims ->> 'jti'
          AND grant_row.vault_id = p_vault_id
          AND grant_row.purpose = p_purpose
          AND grant_row.revoked_at IS NULL
          AND grant_row.expires_at > clock_timestamp()
          AND vault.deleted_at IS NULL
          AND claims ->> 'role' = 'authenticated'
          AND claims ->> 'vault_id' = p_vault_id::text
          AND claims ->> 'realtime_table' = 'vault_ops'
          AND claims ->> 'realtime_purpose' = p_purpose
          AND claims ->> 'realtime_topic' = 'vault:' || p_vault_id::text || ':' || p_purpose
          AND claims ->> 'vault_role' = grant_row.vault_role
    );
$$;


--
-- Name: realtime_topic_allowed(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realtime_topic_allowed(p_topic text, p_extension text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
    claims jsonb := public.current_realtime_claims();
    claimed_vault_id text := claims ->> 'vault_id';
    claimed_purpose text := claims ->> 'realtime_purpose';
BEGIN
    IF claimed_vault_id IS NULL
        OR claimed_vault_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        OR p_topic <> claims ->> 'realtime_topic'
        OR NOT (
            (claimed_purpose = 'sync' AND p_extension = 'broadcast')
            OR (claimed_purpose = 'presence' AND p_extension IN ('broadcast', 'presence'))
        )
    THEN
        RETURN false;
    END IF;

    RETURN public.realtime_grant_allows(claimed_vault_id::uuid, claimed_purpose);
END;
$_$;


--
-- Name: realtime_topic_send_allowed(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.realtime_topic_send_allowed(p_topic text, p_extension text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
    claims jsonb := public.current_realtime_claims();
    claimed_vault_id text := claims ->> 'vault_id';
    claimed_purpose text := claims ->> 'realtime_purpose';
BEGIN
    IF claimed_vault_id IS NULL
        OR claimed_vault_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        OR p_topic <> claims ->> 'realtime_topic'
        OR NOT (
            (claimed_purpose = 'sync' AND p_extension = 'broadcast')
            OR (claimed_purpose = 'presence' AND p_extension = 'presence')
        )
    THEN
        RETURN false;
    END IF;

    RETURN public.realtime_grant_allows(claimed_vault_id::uuid, claimed_purpose);
END;
$_$;


--
-- Name: record_passkey_authentication(text, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_passkey_authentication(p_credential_id text, p_counter bigint) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    UPDATE public.passkey_credentials
    SET counter = GREATEST(counter, p_counter),
        last_used_at = clock_timestamp()
    WHERE credential_id = p_credential_id;

    RETURN FOUND;
END;
$$;


--
-- Name: register_passkey_credential(text, text, text, bigint, text[], text, boolean, text, text, smallint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.register_passkey_credential(p_pubkey_hash text, p_credential_id text, p_public_key text, p_counter bigint, p_transports text[], p_aaguid text, p_backed_up boolean, p_device_type text, p_wrapped_secret text, p_wrap_version smallint, p_label text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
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
$_$;


--
-- Name: reject_vault_op_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_vault_op_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
    RAISE EXCEPTION 'vault_ops is append-only';
END;
$$;


--
-- Name: rekey_vault_members(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rekey_vault_members(p_vault_id uuid, p_owner_pubkey_hash text, p_member_keys jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: revoke_passkey_credential(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_passkey_credential(p_pubkey_hash text, p_credential_id text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    DELETE FROM public.passkey_credentials
    WHERE credential_id = p_credential_id
      AND pubkey_hash = p_pubkey_hash;

    RETURN FOUND;
END;
$$;


--
-- Name: revoke_realtime_grant(text, uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_realtime_grant(p_pubkey_hash text, p_vault_id uuid, p_purpose text, p_grant_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    UPDATE public.realtime_grants
    SET revoked_at = COALESCE(revoked_at, clock_timestamp())
    WHERE id = p_grant_id
      AND vault_id = p_vault_id
      AND pubkey_hash = p_pubkey_hash
      AND purpose = p_purpose;
    RETURN FOUND;
END;
$$;


--
-- Name: rotate_realtime_grant(text, uuid, text, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rotate_realtime_grant(p_pubkey_hash text, p_vault_id uuid, p_purpose text, p_previous_grant_id uuid, p_ttl_seconds integer) RETURNS TABLE(grant_id uuid, vault_role text, expires_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
    no_previous_grant_id constant uuid := '00000000-0000-0000-0000-000000000000'::uuid;
    selected_role text;
    created_grant_id uuid := gen_random_uuid();
    created_expiry timestamptz := clock_timestamp() + make_interval(secs => p_ttl_seconds);
    revoked_count integer;
BEGIN
    IF p_pubkey_hash !~ '^[0-9a-f]{64}$'
        OR p_purpose NOT IN ('sync', 'presence')
        OR p_ttl_seconds NOT BETWEEN 30 AND 300
    THEN
        RAISE EXCEPTION 'realtime grant denied' USING ERRCODE = '42501';
    END IF;

    SELECT membership.role INTO selected_role
    FROM public.vault_memberships membership
    JOIN public.vaults vault ON vault.id = membership.vault_id
    WHERE membership.vault_id = p_vault_id
      AND membership.pubkey_hash = p_pubkey_hash
      AND membership.role IN ('owner', 'member')
      AND vault.deleted_at IS NULL
    FOR SHARE OF membership, vault;

    IF selected_role IS NULL THEN
        RAISE EXCEPTION 'realtime grant denied' USING ERRCODE = '42501';
    END IF;

    -- Keep enough history for diagnostics and delayed refresh, but bound abandoned credentials.
    -- The explicitly presented predecessor is excluded so a backgrounded client can rotate it even
    -- after the retention window. Active sibling grants always have a future expiry and survive.
    DELETE FROM public.realtime_grants grant_row
    WHERE grant_row.pubkey_hash = p_pubkey_hash
      AND grant_row.vault_id = p_vault_id
      AND grant_row.purpose = p_purpose
      AND grant_row.id <> p_previous_grant_id
      AND (
          grant_row.expires_at <= clock_timestamp() - interval '5 minutes'
          OR grant_row.revoked_at <= clock_timestamp() - interval '5 minutes'
      );

    IF p_previous_grant_id <> no_previous_grant_id THEN
        UPDATE public.realtime_grants
        SET revoked_at = clock_timestamp()
        WHERE id = p_previous_grant_id
          AND vault_id = p_vault_id
          AND pubkey_hash = p_pubkey_hash
          AND purpose = p_purpose
          AND revoked_at IS NULL;
        GET DIAGNOSTICS revoked_count = ROW_COUNT;
        IF revoked_count <> 1 THEN
            RAISE EXCEPTION 'realtime grant rotation denied' USING ERRCODE = '42501';
        END IF;
    END IF;

    INSERT INTO public.realtime_grants (
        id, vault_id, pubkey_hash, vault_role, purpose, expires_at
    ) VALUES (
        created_grant_id, p_vault_id, p_pubkey_hash, selected_role, p_purpose, created_expiry
    );

    RETURN QUERY SELECT created_grant_id, selected_role, created_expiry;
END;
$_$;


--
-- Name: route_legacy_vault_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.route_legacy_vault_update() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    inserted_id uuid := COALESCE(NEW.id, extensions.uuid_generate_v4());
BEGIN
    INSERT INTO public.vault_ops (
        id,
        vault_id,
        version_vector,
        encrypted_data,
        author_pubkey_hash,
        created_at,
        legacy_base_snapshot_version,
        legacy_hlc_timestamp
    ) VALUES (
        inserted_id,
        NEW.vault_id,
        NEW.hlc_timestamp,
        NEW.encrypted_data,
        NEW.author_pubkey_hash,
        COALESCE(NEW.created_at, clock_timestamp()),
        NEW.base_snapshot_version,
        NEW.hlc_timestamp
    );

    NEW.id := inserted_id;
    NEW.created_at := COALESCE(NEW.created_at, clock_timestamp());
    RETURN NEW;
END;
$$;


--
-- Name: soft_delete_vault(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.soft_delete_vault(p_vault_id uuid, p_owner_pubkey_hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: passkey_challenges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.passkey_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    challenge text NOT NULL,
    ceremony text NOT NULL,
    pubkey_hash text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT passkey_challenges_ceremony_check CHECK ((ceremony = ANY (ARRAY['registration'::text, 'authentication'::text]))),
    CONSTRAINT passkey_challenges_challenge_check CHECK (((length(challenge) >= 16) AND (length(challenge) <= 256))),
    CONSTRAINT passkey_challenges_pubkey_hash_check CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text))
);

ALTER TABLE ONLY public.passkey_challenges FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE passkey_challenges; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.passkey_challenges IS 'Single-use server-minted WebAuthn challenges. A claimed row is deleted, never reusable.';


--
-- Name: passkey_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.passkey_credentials (
    credential_id text NOT NULL,
    pubkey_hash text NOT NULL,
    public_key text NOT NULL,
    counter bigint DEFAULT 0 NOT NULL,
    transports text[] DEFAULT '{}'::text[] NOT NULL,
    aaguid text,
    backed_up boolean DEFAULT false NOT NULL,
    device_type text DEFAULT 'singleDevice'::text NOT NULL,
    wrapped_secret text NOT NULL,
    wrap_version smallint DEFAULT 1 NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT passkey_credentials_counter_check CHECK ((counter >= 0)),
    CONSTRAINT passkey_credentials_credential_id_check CHECK (((length(credential_id) >= 16) AND (length(credential_id) <= 1023))),
    CONSTRAINT passkey_credentials_device_type_check CHECK ((device_type = ANY (ARRAY['singleDevice'::text, 'multiDevice'::text]))),
    CONSTRAINT passkey_credentials_label_check CHECK ((length(label) <= 64)),
    CONSTRAINT passkey_credentials_pubkey_hash_check CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT passkey_credentials_public_key_check CHECK (((length(public_key) >= 16) AND (length(public_key) <= 4096))),
    CONSTRAINT passkey_credentials_wrap_version_check CHECK ((wrap_version > 0)),
    CONSTRAINT passkey_credentials_wrapped_secret_check CHECK (((length(wrapped_secret) >= 32) AND (length(wrapped_secret) <= 4096)))
);

ALTER TABLE ONLY public.passkey_credentials FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE passkey_credentials; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.passkey_credentials IS 'WebAuthn credential metadata plus the client-encrypted wrapped master identity secret.';


--
-- Name: COLUMN passkey_credentials.wrapped_secret; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.passkey_credentials.wrapped_secret IS 'Client-side ciphertext. The PRF-derived key that opens it never reaches the server.';


--
-- Name: realtime_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.realtime_grants (
    id uuid NOT NULL,
    vault_id uuid NOT NULL,
    pubkey_hash text NOT NULL,
    vault_role text NOT NULL,
    purpose text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT realtime_grants_pubkey_hash_check CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT realtime_grants_purpose_check CHECK ((purpose = ANY (ARRAY['sync'::text, 'presence'::text]))),
    CONSTRAINT realtime_grants_vault_role_check CHECK ((vault_role = ANY (ARRAY['owner'::text, 'member'::text])))
);

ALTER TABLE ONLY public.realtime_grants FORCE ROW LEVEL SECURITY;


--
-- Name: TABLE realtime_grants; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.realtime_grants IS 'Server-minted short-lived Realtime grants. Browser JWTs contain only the opaque grant id.';


--
-- Name: request_nonces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_nonces (
    pubkey_hash text NOT NULL,
    nonce text NOT NULL,
    request_timestamp_ms bigint NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT request_nonces_nonce_check CHECK (((length(nonce) >= 40) AND (length(nonce) <= 64))),
    CONSTRAINT request_nonces_pubkey_hash_check CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: TABLE request_nonces; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.request_nonces IS 'Short-lived replay claims for signatures whose public-key hash was derived after verification.';


--
-- Name: user_data; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_data (
    pubkey_hash text NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: TABLE user_data; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.user_data IS 'Verified public-key identity registry. Vault access and encrypted content live in vault-scoped tables.';


--
-- Name: COLUMN user_data.pubkey_hash; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_data.pubkey_hash IS 'BLAKE2b hash of user public key - server cannot reverse this';


--
-- Name: vault_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vault_invites (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vault_id uuid NOT NULL,
    invite_pubkey text NOT NULL,
    encrypted_vault_key text NOT NULL,
    role text NOT NULL,
    created_by text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    enc_public_key text,
    CONSTRAINT vault_invites_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'member'::text])))
);


--
-- Name: TABLE vault_invites; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.vault_invites IS 'Pending invitations. Invite secret shared via URL fragment (never sent to server).';


--
-- Name: COLUMN vault_invites.invite_pubkey; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_invites.invite_pubkey IS 'Ephemeral pubkey derived from invite secret - unlinkable to invitee';


--
-- Name: COLUMN vault_invites.enc_public_key; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_invites.enc_public_key IS 'Invitee X25519 public key (base64) to store in membership after redemption';


--
-- Name: vault_memberships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vault_memberships (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vault_id uuid NOT NULL,
    pubkey_hash text NOT NULL,
    encrypted_vault_key text NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    enc_public_key text,
    CONSTRAINT vault_memberships_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'member'::text])))
);


--
-- Name: TABLE vault_memberships; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.vault_memberships IS 'Maps users to vaults with role-based access.';


--
-- Name: COLUMN vault_memberships.encrypted_vault_key; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_memberships.encrypted_vault_key IS 'Vault encryption key wrapped with this user X25519 public key';


--
-- Name: COLUMN vault_memberships.enc_public_key; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_memberships.enc_public_key IS 'User X25519 public key (base64) for vault re-keying when members are removed';


--
-- Name: vault_ops; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vault_ops (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vault_id uuid NOT NULL,
    version_vector text NOT NULL,
    encrypted_data text NOT NULL,
    author_pubkey_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    legacy_update_id uuid,
    legacy_base_snapshot_version integer,
    legacy_hlc_timestamp text
);


--
-- Name: TABLE vault_ops; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.vault_ops IS 'All vault CRDT operations, stored forever. Server cannot decrypt data.';


--
-- Name: COLUMN vault_ops.version_vector; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_ops.version_vector IS 'Loro version vector as JSON string. Plaintext to enable server-side filtering without decryption.';


--
-- Name: COLUMN vault_ops.encrypted_data; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_ops.encrypted_data IS 'XChaCha20-Poly1305 encrypted Loro update bytes (base64)';


--
-- Name: COLUMN vault_ops.author_pubkey_hash; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_ops.author_pubkey_hash IS 'BLAKE2b hash of the author public key';


--
-- Name: COLUMN vault_ops.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_ops.created_at IS 'Server-assigned timestamp for consistent ordering';


--
-- Name: vault_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vault_snapshots (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vault_id uuid NOT NULL,
    version integer NOT NULL,
    hlc_timestamp text NOT NULL,
    encrypted_data text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    version_vector text NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: TABLE vault_snapshots; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.vault_snapshots IS 'Latest shallow snapshot per vault for fast cold start. Client creates and uploads when threshold exceeded.';


--
-- Name: COLUMN vault_snapshots.encrypted_data; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_snapshots.encrypted_data IS 'XChaCha20-Poly1305 encrypted Loro snapshot bytes (base64)';


--
-- Name: COLUMN vault_snapshots.version_vector; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_snapshots.version_vector IS 'Loro version vector as JSON string. Plaintext for server-side filtering.';


--
-- Name: COLUMN vault_snapshots.updated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_snapshots.updated_at IS 'When this snapshot was last updated';


--
-- Name: vault_updates; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.vault_updates WITH (security_invoker='true') AS
 SELECT id,
    vault_id,
    COALESCE(legacy_base_snapshot_version, 0) AS base_snapshot_version,
    COALESCE(legacy_hlc_timestamp, version_vector) AS hlc_timestamp,
    encrypted_data,
    author_pubkey_hash,
    created_at
   FROM public.vault_ops;


--
-- Name: VIEW vault_updates; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON VIEW public.vault_updates IS 'Rolling-server compatibility view backed only by permanent vault_ops.';


--
-- Name: vault_updates_legacy; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vault_updates_legacy (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vault_id uuid NOT NULL,
    base_snapshot_version integer NOT NULL,
    hlc_timestamp text NOT NULL,
    encrypted_data text NOT NULL,
    author_pubkey_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: TABLE vault_updates_legacy; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.vault_updates_legacy IS 'Read-only rollback quarantine. Every row is preserved in append-only vault_ops.';


--
-- Name: COLUMN vault_updates_legacy.encrypted_data; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.vault_updates_legacy.encrypted_data IS 'XChaCha20-Poly1305 encrypted Loro update bytes (base64)';


--
-- Name: vaults; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vaults (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);


--
-- Name: TABLE vaults; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.vaults IS 'Vault metadata only. All financial data is in encrypted snapshots/updates.';


--
-- Name: passkey_challenges passkey_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.passkey_challenges
    ADD CONSTRAINT passkey_challenges_pkey PRIMARY KEY (id);


--
-- Name: passkey_credentials passkey_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.passkey_credentials
    ADD CONSTRAINT passkey_credentials_pkey PRIMARY KEY (credential_id);


--
-- Name: realtime_grants realtime_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.realtime_grants
    ADD CONSTRAINT realtime_grants_pkey PRIMARY KEY (id);


--
-- Name: request_nonces request_nonces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_nonces
    ADD CONSTRAINT request_nonces_pkey PRIMARY KEY (pubkey_hash, nonce);


--
-- Name: user_data user_data_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_data
    ADD CONSTRAINT user_data_pkey PRIMARY KEY (pubkey_hash);


--
-- Name: vault_invites vault_invites_invite_pubkey_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_invites
    ADD CONSTRAINT vault_invites_invite_pubkey_key UNIQUE (invite_pubkey);


--
-- Name: vault_invites vault_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_invites
    ADD CONSTRAINT vault_invites_pkey PRIMARY KEY (id);


--
-- Name: vault_memberships vault_memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_memberships
    ADD CONSTRAINT vault_memberships_pkey PRIMARY KEY (id);


--
-- Name: vault_memberships vault_memberships_vault_id_pubkey_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_memberships
    ADD CONSTRAINT vault_memberships_vault_id_pubkey_hash_key UNIQUE (vault_id, pubkey_hash);


--
-- Name: vault_ops vault_ops_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_ops
    ADD CONSTRAINT vault_ops_pkey PRIMARY KEY (id);


--
-- Name: vault_snapshots vault_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_snapshots
    ADD CONSTRAINT vault_snapshots_pkey PRIMARY KEY (id);


--
-- Name: vault_snapshots vault_snapshots_vault_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_snapshots
    ADD CONSTRAINT vault_snapshots_vault_id_unique UNIQUE (vault_id);


--
-- Name: vault_updates_legacy vault_updates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_updates_legacy
    ADD CONSTRAINT vault_updates_pkey PRIMARY KEY (id);


--
-- Name: vaults vaults_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vaults
    ADD CONSTRAINT vaults_pkey PRIMARY KEY (id);


--
-- Name: idx_vault_invites_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vault_invites_expires ON public.vault_invites USING btree (expires_at);


--
-- Name: idx_vault_invites_vault_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vault_invites_vault_created ON public.vault_invites USING btree (vault_id, created_at DESC);


--
-- Name: idx_vault_memberships_pubkey_vault; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vault_memberships_pubkey_vault ON public.vault_memberships USING btree (pubkey_hash, vault_id);


--
-- Name: idx_vault_ops_vault_created_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vault_ops_vault_created_id ON public.vault_ops USING btree (vault_id, created_at, id);


--
-- Name: idx_vault_snapshots_vault_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vault_snapshots_vault_updated ON public.vault_snapshots USING btree (vault_id, updated_at DESC);


--
-- Name: idx_vault_updates_vault_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vault_updates_vault_created ON public.vault_updates_legacy USING btree (vault_id, created_at);


--
-- Name: passkey_challenges_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX passkey_challenges_expires_at_idx ON public.passkey_challenges USING btree (expires_at);


--
-- Name: passkey_credentials_pubkey_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX passkey_credentials_pubkey_hash_idx ON public.passkey_credentials USING btree (pubkey_hash, created_at);


--
-- Name: realtime_grants_active_membership_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX realtime_grants_active_membership_idx ON public.realtime_grants USING btree (vault_id, pubkey_hash, purpose, expires_at) WHERE (revoked_at IS NULL);


--
-- Name: request_nonces_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX request_nonces_expires_at_idx ON public.request_nonces USING btree (expires_at);


--
-- Name: vault_ops_legacy_update_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX vault_ops_legacy_update_id_key ON public.vault_ops USING btree (legacy_update_id) WHERE (legacy_update_id IS NOT NULL);


--
-- Name: vault_ops vault_ops_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER vault_ops_append_only BEFORE DELETE OR UPDATE ON public.vault_ops FOR EACH ROW EXECUTE FUNCTION public.reject_vault_op_mutation();


--
-- Name: vault_updates vault_updates_compatibility_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER vault_updates_compatibility_insert INSTEAD OF INSERT ON public.vault_updates FOR EACH ROW EXECUTE FUNCTION public.route_legacy_vault_update();


--
-- Name: realtime_grants realtime_grants_vault_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.realtime_grants
    ADD CONSTRAINT realtime_grants_vault_id_fkey FOREIGN KEY (vault_id) REFERENCES public.vaults(id);


--
-- Name: vault_invites vault_invites_vault_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_invites
    ADD CONSTRAINT vault_invites_vault_id_fkey FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;


--
-- Name: vault_memberships vault_memberships_vault_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_memberships
    ADD CONSTRAINT vault_memberships_vault_id_fkey FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;


--
-- Name: vault_ops vault_ops_vault_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_ops
    ADD CONSTRAINT vault_ops_vault_id_fkey FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE RESTRICT;


--
-- Name: vault_snapshots vault_snapshots_vault_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_snapshots
    ADD CONSTRAINT vault_snapshots_vault_id_fkey FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;


--
-- Name: vault_updates_legacy vault_updates_legacy_vault_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vault_updates_legacy
    ADD CONSTRAINT vault_updates_legacy_vault_id_fkey FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE RESTRICT;


--
-- Name: passkey_challenges Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.passkey_challenges AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: passkey_credentials Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.passkey_credentials AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: request_nonces Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.request_nonces AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: user_data Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.user_data AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: vault_invites Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.vault_invites AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: vault_memberships Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.vault_memberships AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: vault_snapshots Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.vault_snapshots AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: vault_updates_legacy Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.vault_updates_legacy AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: vaults Direct API access denied; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Direct API access denied" ON public.vaults AS RESTRICTIVE TO authenticated, anon USING (false) WITH CHECK (false);


--
-- Name: vault_ops Exact live Realtime grant reads vault ops; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Exact live Realtime grant reads vault ops" ON public.vault_ops FOR SELECT TO authenticated USING (((vault_id = public.current_realtime_vault_id()) AND public.realtime_grant_allows(vault_id, 'sync'::text)));


--
-- Name: passkey_challenges; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.passkey_challenges ENABLE ROW LEVEL SECURITY;

--
-- Name: passkey_credentials; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.passkey_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: realtime_grants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.realtime_grants ENABLE ROW LEVEL SECURITY;

--
-- Name: request_nonces; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_nonces ENABLE ROW LEVEL SECURITY;

--
-- Name: user_data; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_data ENABLE ROW LEVEL SECURITY;

--
-- Name: vault_invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vault_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: vault_memberships; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vault_memberships ENABLE ROW LEVEL SECURITY;

--
-- Name: vault_ops; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vault_ops ENABLE ROW LEVEL SECURITY;

--
-- Name: vault_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vault_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: vault_updates_legacy; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vault_updates_legacy ENABLE ROW LEVEL SECURITY;

--
-- Name: vaults; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vaults ENABLE ROW LEVEL SECURITY;

-- Reset Supabase's pre-existing default grants before applying the exact application ACLs.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;


GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: FUNCTION accept_vault_invite(p_invite_pubkey text, p_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.accept_vault_invite(p_invite_pubkey text, p_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.accept_vault_invite(p_invite_pubkey text, p_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text) TO service_role;


--
-- Name: FUNCTION append_vault_ops(p_vault_id uuid, p_author_pubkey_hash text, p_ops jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.append_vault_ops(p_vault_id uuid, p_author_pubkey_hash text, p_ops jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.append_vault_ops(p_vault_id uuid, p_author_pubkey_hash text, p_ops jsonb) TO service_role;


--
-- Name: FUNCTION claim_passkey_challenge(p_challenge_id uuid, p_ceremony text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_passkey_challenge(p_challenge_id uuid, p_ceremony text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_passkey_challenge(p_challenge_id uuid, p_ceremony text) TO service_role;


--
-- Name: FUNCTION claim_request_nonce(p_pubkey_hash text, p_nonce text, p_request_timestamp_ms bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_request_nonce(p_pubkey_hash text, p_nonce text, p_request_timestamp_ms bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_request_nonce(p_pubkey_hash text, p_nonce text, p_request_timestamp_ms bigint) TO service_role;


--
-- Name: FUNCTION cleanup_expired_invites(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cleanup_expired_invites() FROM PUBLIC;
GRANT ALL ON FUNCTION public.cleanup_expired_invites() TO service_role;


--
-- Name: FUNCTION create_passkey_challenge(p_challenge text, p_ceremony text, p_ttl_seconds integer, p_pubkey_hash text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_passkey_challenge(p_challenge text, p_ceremony text, p_ttl_seconds integer, p_pubkey_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_passkey_challenge(p_challenge text, p_ceremony text, p_ttl_seconds integer, p_pubkey_hash text) TO service_role;


--
-- Name: FUNCTION create_vault_for_owner(p_owner_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_vault_for_owner(p_owner_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_vault_for_owner(p_owner_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text) TO service_role;


--
-- Name: FUNCTION current_realtime_claims(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.current_realtime_claims() FROM PUBLIC;


--
-- Name: FUNCTION current_realtime_vault_id(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.current_realtime_vault_id() FROM PUBLIC;
GRANT ALL ON FUNCTION public.current_realtime_vault_id() TO authenticated;


--
-- Name: FUNCTION realtime_grant_allows(p_vault_id uuid, p_purpose text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.realtime_grant_allows(p_vault_id uuid, p_purpose text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.realtime_grant_allows(p_vault_id uuid, p_purpose text) TO authenticated;


--
-- Name: FUNCTION realtime_topic_allowed(p_topic text, p_extension text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.realtime_topic_allowed(p_topic text, p_extension text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.realtime_topic_allowed(p_topic text, p_extension text) TO authenticated;


--
-- Name: FUNCTION realtime_topic_send_allowed(p_topic text, p_extension text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.realtime_topic_send_allowed(p_topic text, p_extension text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.realtime_topic_send_allowed(p_topic text, p_extension text) TO authenticated;


--
-- Name: FUNCTION record_passkey_authentication(p_credential_id text, p_counter bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_passkey_authentication(p_credential_id text, p_counter bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_passkey_authentication(p_credential_id text, p_counter bigint) TO service_role;


--
-- Name: FUNCTION register_passkey_credential(p_pubkey_hash text, p_credential_id text, p_public_key text, p_counter bigint, p_transports text[], p_aaguid text, p_backed_up boolean, p_device_type text, p_wrapped_secret text, p_wrap_version smallint, p_label text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.register_passkey_credential(p_pubkey_hash text, p_credential_id text, p_public_key text, p_counter bigint, p_transports text[], p_aaguid text, p_backed_up boolean, p_device_type text, p_wrapped_secret text, p_wrap_version smallint, p_label text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.register_passkey_credential(p_pubkey_hash text, p_credential_id text, p_public_key text, p_counter bigint, p_transports text[], p_aaguid text, p_backed_up boolean, p_device_type text, p_wrapped_secret text, p_wrap_version smallint, p_label text) TO service_role;


--
-- Name: FUNCTION reject_vault_op_mutation(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reject_vault_op_mutation() FROM PUBLIC;


--
-- Name: FUNCTION rekey_vault_members(p_vault_id uuid, p_owner_pubkey_hash text, p_member_keys jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.rekey_vault_members(p_vault_id uuid, p_owner_pubkey_hash text, p_member_keys jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rekey_vault_members(p_vault_id uuid, p_owner_pubkey_hash text, p_member_keys jsonb) TO service_role;


--
-- Name: FUNCTION revoke_passkey_credential(p_pubkey_hash text, p_credential_id text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.revoke_passkey_credential(p_pubkey_hash text, p_credential_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.revoke_passkey_credential(p_pubkey_hash text, p_credential_id text) TO service_role;


--
-- Name: FUNCTION revoke_realtime_grant(p_pubkey_hash text, p_vault_id uuid, p_purpose text, p_grant_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.revoke_realtime_grant(p_pubkey_hash text, p_vault_id uuid, p_purpose text, p_grant_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.revoke_realtime_grant(p_pubkey_hash text, p_vault_id uuid, p_purpose text, p_grant_id uuid) TO service_role;


--
-- Name: FUNCTION rotate_realtime_grant(p_pubkey_hash text, p_vault_id uuid, p_purpose text, p_previous_grant_id uuid, p_ttl_seconds integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.rotate_realtime_grant(p_pubkey_hash text, p_vault_id uuid, p_purpose text, p_previous_grant_id uuid, p_ttl_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rotate_realtime_grant(p_pubkey_hash text, p_vault_id uuid, p_purpose text, p_previous_grant_id uuid, p_ttl_seconds integer) TO service_role;


--
-- Name: FUNCTION route_legacy_vault_update(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.route_legacy_vault_update() FROM PUBLIC;


--
-- Name: FUNCTION soft_delete_vault(p_vault_id uuid, p_owner_pubkey_hash text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.soft_delete_vault(p_vault_id uuid, p_owner_pubkey_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.soft_delete_vault(p_vault_id uuid, p_owner_pubkey_hash text) TO service_role;


--
-- Name: TABLE passkey_credentials; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.passkey_credentials TO service_role;


--
-- Name: TABLE user_data; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.user_data TO service_role;


--
-- Name: TABLE vault_invites; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE ON TABLE public.vault_invites TO service_role;


--
-- Name: TABLE vault_memberships; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vault_memberships TO service_role;


--
-- Name: TABLE vault_ops; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.vault_ops TO service_role;
GRANT SELECT ON TABLE public.vault_ops TO authenticated;


--
-- Name: TABLE vault_snapshots; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.vault_snapshots TO service_role;


--
-- Name: TABLE vault_updates; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.vault_updates TO service_role;


--
-- Name: TABLE vaults; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.vaults TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--



-- Supabase owns realtime.messages and the publication; a public-schema dump cannot include these.
CREATE POLICY "MoneyFlow private Realtime receives" ON realtime.messages
    FOR SELECT TO authenticated
    USING (public.realtime_topic_allowed(realtime.topic(), extension::text));
CREATE POLICY "MoneyFlow private Realtime sends" ON realtime.messages
    FOR INSERT TO authenticated
    WITH CHECK (public.realtime_topic_send_allowed(realtime.topic(), extension::text));
GRANT SELECT, INSERT ON realtime.messages TO authenticated;
ALTER PUBLICATION supabase_realtime OWNER TO postgres;
ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.vault_ops;

-- Do not inherit browser access from the platform's defaults for future application objects.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

COMMIT;
