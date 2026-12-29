-- MoneyTag fresh-install baseline. Do not replay over an existing application schema.
BEGIN;
SET LOCAL check_function_bodies = off;

-- Platform extensions and role grants may already exist on Supabase.
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_graphql WITH SCHEMA graphql;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;

GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;

-- Do not inherit the platform's permissive grants when creating application objects.

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON SEQUENCES FROM "anon";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON SEQUENCES FROM "authenticated";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON SEQUENCES FROM "service_role";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON FUNCTIONS FROM "anon";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON FUNCTIONS FROM "authenticated";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON FUNCTIONS FROM "service_role";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON TABLES FROM "anon";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON TABLES FROM "authenticated";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON TABLES FROM "service_role";

CREATE TABLE "public"."passkey_challenges" (
  "id"          uuid                     NOT NULL DEFAULT gen_random_uuid(),
  "challenge"   text                     NOT NULL,
  "ceremony"    text                     NOT NULL,
  "pubkey_hash" text,
  "expires_at"  timestamp with time zone NOT NULL,
  "created_at"  timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "passkey_challenges_ceremony_check" CHECK ((ceremony = ANY (ARRAY['registration'::text, 'authentication'::text]))),
  CONSTRAINT "passkey_challenges_challenge_check" CHECK (((length(challenge) >= 16) AND (length(challenge) <= 256))),
  CONSTRAINT "passkey_challenges_pkey" PRIMARY KEY (id),
  CONSTRAINT "passkey_challenges_pubkey_hash_check" CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text))
);

ALTER TABLE "public"."passkey_challenges"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."passkey_challenges"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."passkey_challenges" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."passkey_credentials" (
  "credential_id"  text                     NOT NULL,
  "pubkey_hash"    text                     NOT NULL,
  "public_key"     text                     NOT NULL,
  "counter"        bigint                   NOT NULL DEFAULT 0,
  "transports"     text[]                   NOT NULL DEFAULT '{}'::text[],
  "aaguid"         text,
  "backed_up"      boolean                  NOT NULL DEFAULT false,
  "device_type"    text                     NOT NULL DEFAULT 'singleDevice'::text,
  "wrapped_secret" text                     NOT NULL,
  "wrap_version"   smallint                 NOT NULL DEFAULT 1,
  "label"          text                     NOT NULL DEFAULT ''::text,
  "created_at"     timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "last_used_at"   timestamp with time zone,
  CONSTRAINT "passkey_credentials_counter_check" CHECK ((counter >= 0)),
  CONSTRAINT "passkey_credentials_credential_id_check" CHECK (((length(credential_id) >= 16) AND (length(credential_id) <= 1023))),
  CONSTRAINT "passkey_credentials_device_type_check" CHECK ((device_type = ANY (ARRAY['singleDevice'::text, 'multiDevice'::text]))),
  CONSTRAINT "passkey_credentials_label_check" CHECK ((length(label) <= 64)),
  CONSTRAINT "passkey_credentials_pkey" PRIMARY KEY (credential_id),
  CONSTRAINT "passkey_credentials_pubkey_hash_check" CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text)),
  CONSTRAINT "passkey_credentials_public_key_check" CHECK (((length(public_key) >= 16) AND (length(public_key) <= 4096))),
  CONSTRAINT "passkey_credentials_wrap_version_check" CHECK ((wrap_version > 0)),
  CONSTRAINT "passkey_credentials_wrapped_secret_check" CHECK (((length(wrapped_secret) >= 32) AND (length(wrapped_secret) <= 4096)))
);

ALTER TABLE "public"."passkey_credentials"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."passkey_credentials"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."passkey_credentials" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."realtime_grants" (
  "id"            uuid                     NOT NULL,
  "vault_id"      uuid                     NOT NULL,
  "pubkey_hash"   text                     NOT NULL,
  "vault_role"    text                     NOT NULL,
  "purpose"       text                     NOT NULL,
  "expires_at"    timestamp with time zone NOT NULL,
  "revoked_at"    timestamp with time zone,
  "created_at"    timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "delegation_id" uuid,
  CONSTRAINT "realtime_grants_pkey" PRIMARY KEY (id),
  CONSTRAINT "realtime_grants_pubkey_hash_check" CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text)),
  CONSTRAINT "realtime_grants_purpose_check" CHECK ((purpose = ANY (ARRAY['sync'::text, 'presence'::text]))),
  CONSTRAINT "realtime_grants_vault_role_check" CHECK ((vault_role = ANY (ARRAY['owner'::text, 'member'::text])))
);

ALTER TABLE "public"."realtime_grants"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."realtime_grants"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."realtime_grants" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."request_nonces" (
  "pubkey_hash"          text                     NOT NULL,
  "nonce"                text                     NOT NULL,
  "request_timestamp_ms" bigint                   NOT NULL,
  "expires_at"           timestamp with time zone NOT NULL,
  CONSTRAINT "request_nonces_nonce_check" CHECK (((length(nonce) >= 40) AND (length(nonce) <= 64))),
  CONSTRAINT "request_nonces_pkey" PRIMARY KEY (pubkey_hash, nonce),
  CONSTRAINT "request_nonces_pubkey_hash_check" CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text))
);

ALTER TABLE "public"."request_nonces"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."request_nonces" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."session_delegations" (
  "id"                  uuid                     NOT NULL DEFAULT gen_random_uuid(),
  "vault_id"            uuid                     NOT NULL,
  "pubkey_hash"         text                     NOT NULL,
  "session_pubkey_hash" text                     NOT NULL,
  "encrypted_vault_key" text                     NOT NULL,
  "expires_at"          timestamp with time zone NOT NULL DEFAULT (clock_timestamp() + '12:00:00'::interval),
  CONSTRAINT "session_delegations_key_check" CHECK (((session_pubkey_hash ~ '^[0-9a-f]{64}$'::text) AND (session_pubkey_hash <> pubkey_hash))),
  CONSTRAINT "session_delegations_pkey" PRIMARY KEY (id),
  CONSTRAINT "session_delegations_wrapper_check" CHECK (((length(encrypted_vault_key) >= 1) AND (length(encrypted_vault_key) <= 4096)))
);

ALTER TABLE "public"."session_delegations"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."session_delegations"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."session_delegations" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."user_data" (
  "pubkey_hash" text                     NOT NULL,
  "updated_at"  timestamp with time zone DEFAULT now(),
  CONSTRAINT "user_data_pkey" PRIMARY KEY (pubkey_hash)
);

ALTER TABLE "public"."user_data"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."user_data" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_invites" (
  "id"                  uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"            uuid                     NOT NULL,
  "invite_pubkey"       text                     NOT NULL,
  "encrypted_vault_key" text                     NOT NULL,
  "role"                text                     NOT NULL,
  "created_by"          text                     NOT NULL,
  "expires_at"          timestamp with time zone NOT NULL,
  "created_at"          timestamp with time zone DEFAULT now(),
  "enc_public_key"      text,
  "redemption_pubkey"   text,
  CONSTRAINT "vault_invites_invite_pubkey_key" UNIQUE (invite_pubkey),
  CONSTRAINT "vault_invites_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_invites_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'member'::text])))
);

ALTER TABLE "public"."vault_invites"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_invites" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_memberships" (
  "id"                  uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"            uuid                     NOT NULL,
  "pubkey_hash"         text                     NOT NULL,
  "encrypted_vault_key" text                     NOT NULL,
  "role"                text                     NOT NULL,
  "created_at"          timestamp with time zone DEFAULT now(),
  "enc_public_key"      text,
  CONSTRAINT "vault_memberships_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_memberships_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'member'::text]))),
  CONSTRAINT "vault_memberships_vault_id_pubkey_hash_key" UNIQUE (vault_id, pubkey_hash)
);

ALTER TABLE "public"."vault_memberships"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_memberships" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_peers" (
  "vault_id" uuid NOT NULL,
  "peer_id"  text NOT NULL,
  CONSTRAINT "vault_peers_peer_id_check"
    CHECK (((peer_id ~ '^(0|[1-9][0-9]{0,19})$'::text) AND ((length(peer_id) < 20) OR ((peer_id COLLATE "C") <= '18446744073709551615'::text)))),
  CONSTRAINT "vault_peers_pkey" PRIMARY KEY (vault_id, peer_id)
);

ALTER TABLE "public"."vault_peers"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_peers"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_peers" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_snapshot_versions" (
  "vault_id"    uuid    NOT NULL,
  "snapshot_id" uuid    NOT NULL,
  "peer_id"     text    NOT NULL,
  "counter"     integer NOT NULL,
  CONSTRAINT "vault_snapshot_versions_counter_check" CHECK ((counter >= 0)),
  CONSTRAINT "vault_snapshot_versions_pkey" PRIMARY KEY (vault_id, snapshot_id, peer_id)
);

ALTER TABLE "public"."vault_snapshot_versions"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_snapshot_versions"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_snapshot_versions" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_snapshots" (
  "id"             uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"       uuid                     NOT NULL,
  "version"        integer                  NOT NULL,
  "hlc_timestamp"  text                     NOT NULL,
  "encrypted_data" text                     NOT NULL,
  "created_at"     timestamp with time zone DEFAULT now(),
  "version_vector" text                     NOT NULL,
  "updated_at"     timestamp with time zone DEFAULT now(),
  "revision"       bigint                   NOT NULL,
  CONSTRAINT "vault_snapshots_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_snapshots_vault_id_id_key" UNIQUE (vault_id, id),
  CONSTRAINT "vault_snapshots_vault_id_revision_key" UNIQUE (vault_id, revision)
);

ALTER TABLE "public"."vault_snapshots"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_snapshots"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_update_ranges" (
  "vault_id"      uuid    NOT NULL,
  "op_id"         uuid    NOT NULL,
  "peer_id"       text    NOT NULL,
  "start_counter" integer NOT NULL,
  "end_counter"   integer NOT NULL,
  CONSTRAINT "vault_update_ranges_check" CHECK ((end_counter > start_counter)),
  CONSTRAINT "vault_update_ranges_pkey" PRIMARY KEY (op_id, peer_id),
  CONSTRAINT "vault_update_ranges_start_counter_check" CHECK ((start_counter >= 0))
);

ALTER TABLE "public"."vault_update_ranges"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_update_ranges"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_update_ranges" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_updates_legacy" (
  "id"                    uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"              uuid                     NOT NULL,
  "base_snapshot_version" integer                  NOT NULL,
  "hlc_timestamp"         text                     NOT NULL,
  "encrypted_data"        text                     NOT NULL,
  "author_pubkey_hash"    text                     NOT NULL,
  "created_at"            timestamp with time zone DEFAULT now(),
  CONSTRAINT "vault_updates_legacy_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."vault_updates_legacy"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_updates_legacy" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_updates" (
  "id"                           uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"                     uuid                     NOT NULL,
  "encrypted_data"               text                     NOT NULL,
  "author_pubkey_hash"           text                     NOT NULL,
  "created_at"                   timestamp with time zone DEFAULT now(),
  "legacy_update_id"             uuid,
  "legacy_base_snapshot_version" integer,
  "legacy_hlc_timestamp"         text,
  CONSTRAINT "vault_updates_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."vault_updates"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_updates" FROM "anon", "service_role";

CREATE TABLE "public"."vaults" (
  "id"            uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "created_at"    timestamp with time zone DEFAULT now(),
  "deleted_at"    timestamp with time zone,
  "key_version"   integer                  NOT NULL DEFAULT 1,
  "key_history"   jsonb                    NOT NULL DEFAULT '[]'::jsonb,
  "genesis_op_id" uuid,
  CONSTRAINT "vaults_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."vaults"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vaults" FROM "anon", "authenticated", "service_role";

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

    IF jsonb_typeof(p_ops) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'invalid operation batch' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY SELECT public.store_vault_ops(p_vault_id, p_author_pubkey_hash, p_ops);
END;
$function$;

REVOKE ALL ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.claim_passkey_challenge (
  p_challenge_id uuid,
  p_ceremony     text
)
  RETURNS TABLE (
    challenge   text,
    pubkey_hash text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    RETURN QUERY
    DELETE FROM public.passkey_challenges
    WHERE id = p_challenge_id
      AND ceremony = p_ceremony
      AND expires_at >= clock_timestamp()
    RETURNING passkey_challenges.challenge, passkey_challenges.pubkey_hash;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.claim_request_nonce (
  p_pubkey_hash          text,
  p_nonce                text,
  p_request_timestamp_ms bigint
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.cleanup_expired_invites()
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    DELETE FROM public.vault_invites WHERE expires_at < clock_timestamp();
$function$;

REVOKE ALL ON FUNCTION "public"."cleanup_expired_invites"() FROM PUBLIC, "anon", "authenticated", "service_role";

CREATE OR REPLACE FUNCTION public.create_passkey_challenge (
  p_challenge   text,
  p_ceremony    text,
  p_ttl_seconds integer,
  p_pubkey_hash text    DEFAULT NULL::text
)
  RETURNS TABLE (
    challenge_id uuid,
    challenge    text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.create_session_delegation (
  p_pubkey_hash         text,
  p_vault_id            uuid,
  p_session_pubkey_hash text,
  p_encrypted_vault_key text,
  p_key_version         integer                  DEFAULT 1,
  p_duration_hours      integer                  DEFAULT 12,
  p_expires_by          timestamp with time zone DEFAULT NULL::timestamp WITH time zone
)
  RETURNS TABLE (
    delegation_id uuid,
    expires_at    timestamp with time zone
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    deadline timestamptz;
BEGIN
    IF p_duration_hours IS NULL OR p_duration_hours NOT IN (0, 12, 24, 168, 720) THEN
        RAISE EXCEPTION 'invalid session duration' USING ERRCODE = '22023';
    END IF;
    IF NOT public.lock_vault_write(p_vault_id, p_pubkey_hash, p_key_version, NULL) THEN
        RETURN;
    END IF;
    DELETE FROM public.session_delegations d WHERE d.vault_id = p_vault_id
        AND d.pubkey_hash = p_pubkey_hash AND d.expires_at <= clock_timestamp();

    -- A vault switch may shorten the server lifetime to the original unlock deadline.
    deadline := least(coalesce(p_expires_by, 'infinity'::timestamptz),
        CASE WHEN p_duration_hours = 0 THEN 'infinity'::timestamptz
             ELSE clock_timestamp() + make_interval(hours => p_duration_hours) END);
    IF deadline <= clock_timestamp() THEN
        RAISE EXCEPTION 'session deadline elapsed' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY INSERT INTO public.session_delegations AS d
        (vault_id, pubkey_hash, session_pubkey_hash, encrypted_vault_key, expires_at)
        VALUES (p_vault_id, p_pubkey_hash, p_session_pubkey_hash, p_encrypted_vault_key, deadline)
        RETURNING d.id, d.expires_at;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer, integer, timestamp WITH time zone) FROM PUBLIC, "anon", "authenticated";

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

REVOKE ALL ON FUNCTION "public"."create_vault_for_owner"(text, text, text) FROM PUBLIC, "anon", "authenticated", "service_role";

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

CREATE OR REPLACE FUNCTION public.create_vault_with_genesis (
  p_owner_pubkey_hash   text,
  p_encrypted_vault_key text,
  p_enc_public_key      text,
  p_operation_id        uuid,
  p_encrypted_data      text,
  p_ranges              jsonb
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    created_vault_id uuid;
BEGIN
    IF p_operation_id IS NULL OR COALESCE(length(p_encrypted_data), 0) = 0 THEN
        RAISE EXCEPTION 'missing initial operation' USING ERRCODE = '22023';
    END IF;

    created_vault_id := public.create_vault_for_owner(
        p_owner_pubkey_hash, p_encrypted_vault_key, p_enc_public_key
    );
    -- A duplicate ID must abort the whole transaction, even when the ciphertext matches.
    PERFORM public.store_vault_ops(created_vault_id, p_owner_pubkey_hash, jsonb_build_array(
        jsonb_build_object('id', p_operation_id, 'encrypted_data', p_encrypted_data, 'ranges', p_ranges)));
    IF NOT FOUND THEN
        RAISE EXCEPTION 'operation identity conflict' USING ERRCODE = '23505';
    END IF;
    UPDATE public.vaults SET genesis_op_id = p_operation_id WHERE id = created_vault_id;
    RETURN created_vault_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, jsonb) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.current_realtime_claims()
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
    SELECT COALESCE(
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb,
        '{}'::jsonb
    );
$function$;

REVOKE ALL ON FUNCTION "public"."current_realtime_claims"() FROM PUBLIC, "anon", "authenticated", "service_role";

CREATE OR REPLACE FUNCTION public.current_realtime_vault_id()
  RETURNS uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT nullif(public.current_realtime_claims() ->> 'vault_id', '')::uuid;
$function$;

REVOKE ALL ON FUNCTION "public"."current_realtime_vault_id"() FROM PUBLIC, "anon", "service_role";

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

REVOKE ALL ON FUNCTION "public"."invalidate_membership_sessions"() FROM PUBLIC, "anon", "authenticated", "service_role";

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

REVOKE ALL ON FUNCTION "public"."lock_vault_write"(uuid, text, integer, uuid) FROM PUBLIC, "anon", "authenticated", "service_role";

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

CREATE OR REPLACE FUNCTION public.read_missing_ops (
  p_pubkey_hash      text,
  p_vault_id         uuid,
  p_clock            jsonb,
  p_limit            integer,
  p_delegation_id    uuid                     DEFAULT NULL::uuid,
  p_after_created_at timestamp with time zone DEFAULT NULL::timestamp WITH time zone,
  p_after_id         uuid                     DEFAULT NULL::uuid
)
  RETURNS TABLE (
    id                 uuid,
    author_pubkey_hash text,
    created_at         timestamp with time zone,
    encrypted_data     text,
    total_count        bigint,
    has_genesis        boolean,
    has_more           boolean
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    genesis_id uuid;
    genesis_present boolean;
    replay_count bigint;
BEGIN
    SELECT m.genesis_op_id INTO genesis_id
    FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
    WHERE m.vault_id = p_vault_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    IF (p_after_created_at IS NULL) <> (p_after_id IS NULL) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'invalid operation page' USING ERRCODE = '22023';
    END IF;
    IF NOT public.valid_loro_clock(p_clock) THEN
        RAISE EXCEPTION 'invalid operation clock' USING ERRCODE = '22023';
    END IF;

    genesis_present := EXISTS (SELECT FROM public.vault_updates o
        WHERE o.id = genesis_id AND o.vault_id = p_vault_id);
    -- Continuations walk the vault's chronological index once across pages.
    -- Probe by operation ID so a large backlog is never recounted or re-sorted.
    IF p_after_id IS NOT NULL THEN
        RETURN QUERY
        WITH candidates AS MATERIALIZED (
            SELECT o.id, o.created_at
            FROM public.vault_updates o
            WHERE o.vault_id = p_vault_id AND (o.created_at, o.id) > (p_after_created_at, p_after_id)
              AND (p_clock = '{}'::jsonb OR EXISTS (
                  SELECT FROM public.vault_update_ranges r
                  WHERE r.op_id = o.id AND r.vault_id = p_vault_id
                    AND r.end_counter > coalesce((p_clock->>r.peer_id)::integer, 0)
                  OFFSET 0
              ))
            ORDER BY o.created_at, o.id LIMIT (p_limit + 1)
        )
        SELECT c.id, payload.author_pubkey_hash, c.created_at,
               payload.encrypted_data, NULL::bigint, genesis_present,
               lead(c.id) OVER (ORDER BY c.created_at, c.id) IS NOT NULL
        FROM candidates c CROSS JOIN LATERAL (
            SELECT o.author_pubkey_hash, o.encrypted_data FROM public.vault_updates o
            WHERE o.id = c.id AND o.vault_id = p_vault_id
            OFFSET 0
        ) payload
        ORDER BY c.created_at, c.id LIMIT p_limit;
        RETURN;
    END IF;
    IF p_clock = '{}'::jsonb THEN
        SELECT count(*) INTO replay_count FROM public.vault_updates o WHERE o.vault_id = p_vault_id;
        RETURN QUERY
        SELECT o.id, o.author_pubkey_hash, o.created_at,
               o.encrypted_data, replay_count, genesis_present,
               row_number() OVER (ORDER BY o.created_at, o.id) < replay_count
        FROM public.vault_updates o WHERE o.vault_id = p_vault_id
        ORDER BY o.created_at, o.id LIMIT p_limit;
        RETURN;
    END IF;

    -- Keep the range scan parameterized per peer. An unknown peer starts at zero.
    -- Deduplicate before ordering and counting, then fetch only this page of ciphertext.
    RETURN QUERY
    WITH missing AS (
        SELECT DISTINCT hit.op_id
        FROM public.vault_peers p
        CROSS JOIN LATERAL (
            SELECT r.op_id FROM public.vault_update_ranges r
            WHERE r.vault_id = p_vault_id AND r.peer_id = p.peer_id
              AND r.end_counter > coalesce((p_clock->>p.peer_id)::integer, 0)
            OFFSET 0
        ) hit WHERE p.vault_id = p_vault_id
    ), page AS MATERIALIZED (
        SELECT m.op_id, meta.created_at, count(*) OVER () AS matches
        FROM missing m CROSS JOIN LATERAL (
            SELECT o.created_at FROM public.vault_updates o
            WHERE o.id = m.op_id AND o.vault_id = p_vault_id
            OFFSET 0
        ) meta
        ORDER BY meta.created_at, m.op_id LIMIT p_limit
    )
    SELECT p.op_id, payload.author_pubkey_hash, p.created_at,
           payload.encrypted_data, p.matches, genesis_present,
           row_number() OVER (ORDER BY p.created_at, p.op_id) < p.matches
    FROM page p CROSS JOIN LATERAL (
        SELECT o.author_pubkey_hash, o.encrypted_data FROM public.vault_updates o
        WHERE o.id = p.op_id AND o.vault_id = p_vault_id
        OFFSET 0
    ) payload
    ORDER BY p.created_at, p.op_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_missing_ops"(text, uuid, jsonb, integer, uuid, timestamp WITH time zone, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_passkey_credentials (
  p_pubkey_hash text
)
  RETURNS TABLE (
    credential_id text,
    label         text,
    created_at    timestamp with time zone,
    last_used_at  timestamp with time zone,
    transports    text[],
    backed_up     boolean
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT c.credential_id, c.label, c.created_at, c.last_used_at, c.transports, c.backed_up
    FROM public.passkey_credentials c
    WHERE c.pubkey_hash = p_pubkey_hash
    ORDER BY c.created_at, c.credential_id;
$function$;

REVOKE ALL ON FUNCTION "public"."read_passkey_credentials"(text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_passkey_for_authentication (
  p_credential_id text
)
  RETURNS TABLE (
    credential_id  text,
    public_key     text,
    counter        bigint,
    transports     text[],
    wrapped_secret text,
    wrap_version   smallint,
    pubkey_hash    text
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT c.credential_id, c.public_key, c.counter, c.transports,
        c.wrapped_secret, c.wrap_version, c.pubkey_hash
    FROM public.passkey_credentials c
    WHERE c.credential_id = p_credential_id;
$function$;

REVOKE ALL ON FUNCTION "public"."read_passkey_for_authentication"(text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_sync_snapshot (
  p_pubkey_hash   text,
  p_vault_id      uuid,
  p_delegation_id uuid    DEFAULT NULL::uuid,
  p_index         integer DEFAULT '-1'::integer,
  p_include_data  boolean DEFAULT false,
  p_max_clock     jsonb   DEFAULT NULL::jsonb
)
  RETURNS TABLE (
    id             uuid,
    version        integer,
    hlc_timestamp  text,
    encrypted_data text,
    created_at     timestamp with time zone,
    version_vector text,
    updated_at     timestamp with time zone
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF p_vault_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
        WHERE m.vault_id = p_vault_id
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;

    IF p_index = -1 THEN
        RETURN QUERY
        SELECT s.id, s.version, s.hlc_timestamp, CASE WHEN p_include_data THEN s.encrypted_data END,
               s.created_at, s.version_vector, s.updated_at
        FROM public.vault_snapshots s
        WHERE s.vault_id = p_vault_id ORDER BY s.revision DESC LIMIT 1;
    ELSIF p_index BETWEEN 0 AND 3 THEN
        IF p_max_clock IS NOT NULL AND NOT public.valid_loro_clock(p_max_clock) THEN
            RAISE EXCEPTION 'invalid snapshot clock' USING ERRCODE = '22023';
        END IF;
        RETURN QUERY
        SELECT NULL::uuid, NULL::integer, NULL::text, CASE WHEN p_include_data THEN h.encrypted_data END,
               NULL::timestamptz, h.version_vector, NULL::timestamptz
        FROM (
            SELECT s.id, s.vault_id, s.revision, s.encrypted_data, s.version_vector
            FROM public.vault_snapshots s WHERE s.vault_id = p_vault_id
            ORDER BY s.revision DESC OFFSET 1
        ) h
        -- Client-supplied clocks can guide recovery, but cannot rule out a usable snapshot.
        ORDER BY (p_max_clock IS NOT NULL AND EXISTS (
            SELECT FROM public.vault_snapshot_versions v
            WHERE v.vault_id = h.vault_id AND v.snapshot_id = h.id
              AND v.counter > coalesce((p_max_clock->>v.peer_id)::integer, 0)
        )) ASC, h.revision DESC LIMIT 1 OFFSET p_index;
    ELSE
        RAISE EXCEPTION 'invalid recovery index' USING ERRCODE = '22023';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean, jsonb) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_sync_totals (
  p_pubkey_hash   text,
  p_vault_id      uuid,
  p_delegation_id uuid DEFAULT NULL::uuid
)
  RETURNS TABLE (
    op_count   bigint,
    byte_count bigint
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
        WHERE m.vault_id = p_vault_id
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT count(*), coalesce(sum(octet_length(o.encrypted_data)), 0)
    FROM public.vault_updates o WHERE o.vault_id = p_vault_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_sync_totals"(text, uuid, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_user_identity (
  p_pubkey_hash text
)
  RETURNS TABLE (
    updated_at timestamp with time zone
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT u.updated_at FROM public.user_data u WHERE u.pubkey_hash = p_pubkey_hash;
$function$;

REVOKE ALL ON FUNCTION "public"."read_user_identity"(text) FROM PUBLIC, "anon", "authenticated", "service_role";

CREATE OR REPLACE FUNCTION public.read_vault_invites (
  p_pubkey_hash text,
  p_vault_id    uuid
)
  RETURNS TABLE (
    id         uuid,
    role       text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone
  )
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT i.id, i.role, i.expires_at, i.created_at FROM public.vault_invites i
    WHERE i.vault_id=p_vault_id AND i.redemption_pubkey IS NOT NULL AND EXISTS (
        SELECT FROM public.read_vault_memberships(p_pubkey_hash,p_vault_id) m WHERE m.role='owner'
    );
$function$;

REVOKE ALL ON FUNCTION "public"."read_vault_invites"(text, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_vault_members (
  p_pubkey_hash   text,
  p_vault_id      uuid,
  p_delegation_id uuid DEFAULT NULL::uuid
)
  RETURNS TABLE (
    pubkey_hash    text,
    role           text,
    created_at     timestamp with time zone,
    enc_public_key text
  )
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT m.pubkey_hash, m.role, m.created_at, m.enc_public_key
    FROM public.vault_memberships m
    WHERE m.vault_id=p_vault_id AND EXISTS (
        SELECT FROM public.read_vault_memberships(p_pubkey_hash,p_vault_id,p_delegation_id)
    );
$function$;

REVOKE ALL ON FUNCTION "public"."read_vault_members"(text, uuid, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_vault_memberships (
  p_pubkey_hash   text,
  p_vault_id      uuid DEFAULT NULL::uuid,
  p_delegation_id uuid DEFAULT NULL::uuid
)
  RETURNS TABLE (
    vault_id            uuid,
    role                text,
    encrypted_vault_key text,
    created_at          timestamp with time zone,
    vault_created_at    timestamp with time zone,
    key_version         integer,
    key_history         jsonb,
    genesis_op_id       uuid
  )
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT m.vault_id, m.role, coalesce(d.encrypted_vault_key,m.encrypted_vault_key), m.created_at,
        v.created_at, v.key_version, CASE WHEN p_vault_id IS NOT NULL THEN v.key_history END, v.genesis_op_id
    FROM public.vault_memberships m
    JOIN public.vaults v ON v.id=m.vault_id
    LEFT JOIN public.session_delegations d ON d.id=p_delegation_id
        AND d.vault_id=m.vault_id AND d.pubkey_hash=m.pubkey_hash AND d.expires_at>clock_timestamp()
    WHERE m.pubkey_hash=p_pubkey_hash AND v.deleted_at IS NULL
        AND (p_vault_id IS NULL OR m.vault_id=p_vault_id)
        AND (p_delegation_id IS NULL OR d.id IS NOT NULL);
$function$;

REVOKE ALL ON FUNCTION "public"."read_vault_memberships"(text, uuid, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.realtime_grant_allows (
  p_vault_id uuid,
  p_purpose  text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
          AND claims ->> 'realtime_table' = 'vault_updates'
          AND claims ->> 'realtime_purpose' = p_purpose
          AND claims ->> 'realtime_topic' = 'vault:' || p_vault_id::text || ':' || p_purpose
          AND claims ->> 'vault_role' = grant_row.vault_role
    );
$function$;

REVOKE ALL ON FUNCTION "public"."realtime_grant_allows"(uuid, text) FROM PUBLIC, "anon", "service_role";

CREATE OR REPLACE FUNCTION public.realtime_topic_allowed (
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
        OR NOT (
            (claimed_purpose = 'sync' AND p_extension = 'broadcast')
            OR (claimed_purpose = 'presence' AND p_extension IN ('broadcast', 'presence'))
        )
    THEN
        RETURN false;
    END IF;

    RETURN public.realtime_grant_allows(claimed_vault_id::uuid, claimed_purpose);
END;
$function$;

REVOKE ALL ON FUNCTION "public"."realtime_topic_allowed"(text, text) FROM PUBLIC, "anon", "service_role";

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

REVOKE ALL ON FUNCTION "public"."realtime_topic_send_allowed"(text, text) FROM PUBLIC, "anon", "service_role";

CREATE OR REPLACE FUNCTION public.record_passkey_authentication (
  p_credential_id text,
  p_counter       bigint
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    UPDATE public.passkey_credentials
    SET counter = GREATEST(counter, p_counter),
        last_used_at = clock_timestamp()
    WHERE credential_id = p_credential_id;

    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."record_passkey_authentication"(text, bigint) FROM PUBLIC, "anon", "authenticated";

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

REVOKE ALL ON FUNCTION "public"."register_passkey_credential"(text, text, text, bigint, text[], text, boolean, text, text, smallint, text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.register_user_identity (
  p_pubkey_hash text
)
  RETURNS TABLE (
    is_new     boolean,
    updated_at timestamp with time zone
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF p_pubkey_hash IS NULL OR p_pubkey_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invalid identity' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY INSERT INTO public.user_data AS u (pubkey_hash)
        VALUES (p_pubkey_hash)
        ON CONFLICT (pubkey_hash) DO NOTHING
        RETURNING true, u.updated_at;

    -- A concurrent registration can win the insert. Read its committed row in a new statement.
    IF NOT FOUND THEN
        RETURN QUERY SELECT false, u.updated_at FROM public.read_user_identity(p_pubkey_hash) u;
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."register_user_identity"(text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.reject_vault_op_mutation()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
    RAISE EXCEPTION 'vault_updates is append-only';
END;
$function$;

REVOKE ALL ON FUNCTION "public"."reject_vault_op_mutation"() FROM PUBLIC, "anon", "authenticated", "service_role";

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

REVOKE ALL ON FUNCTION "public"."rekey_vault_members"(uuid, text, jsonb) FROM PUBLIC, "anon", "authenticated", "service_role";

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

CREATE OR REPLACE FUNCTION public.resolve_session_delegation (
  p_delegation_id       uuid,
  p_session_pubkey_hash text
)
  RETURNS TABLE (
    pubkey_hash         text,
    vault_id            uuid,
    encrypted_vault_key text
  )
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT d.pubkey_hash, d.vault_id, d.encrypted_vault_key
    FROM public.session_delegations d JOIN public.vaults v ON v.id = d.vault_id
    WHERE d.id = p_delegation_id AND d.session_pubkey_hash = p_session_pubkey_hash
        AND d.expires_at > clock_timestamp() AND v.deleted_at IS NULL;
$function$;

REVOKE ALL ON FUNCTION "public"."resolve_session_delegation"(uuid, text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.revoke_delegated_realtime_grant (
  p_delegation_id uuid,
  p_pubkey_hash   text,
  p_vault_id      uuid,
  p_purpose       text,
  p_grant_id      uuid
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    UPDATE public.realtime_grants SET revoked_at = COALESCE(revoked_at, clock_timestamp())
        WHERE id = p_grant_id AND delegation_id = p_delegation_id AND pubkey_hash = p_pubkey_hash
        AND vault_id = p_vault_id AND purpose = p_purpose;
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."revoke_delegated_realtime_grant"(uuid, text, uuid, text, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.revoke_passkey_credential (
  p_pubkey_hash   text,
  p_credential_id text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    DELETE FROM public.passkey_credentials
    WHERE credential_id = p_credential_id
      AND pubkey_hash = p_pubkey_hash;

    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."revoke_passkey_credential"(text, text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.revoke_realtime_grant (
  p_pubkey_hash text,
  p_vault_id    uuid,
  p_purpose     text,
  p_grant_id    uuid
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    UPDATE public.realtime_grants
    SET revoked_at = COALESCE(revoked_at, clock_timestamp())
    WHERE id = p_grant_id
      AND vault_id = p_vault_id
      AND pubkey_hash = p_pubkey_hash
      AND purpose = p_purpose;
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."revoke_realtime_grant"(text, uuid, text, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.revoke_session_delegation (
  p_delegation_id uuid,
  p_pubkey_hash   text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    -- Removing the parent also removes every Realtime grant it minted.
    DELETE FROM public.session_delegations WHERE id = p_delegation_id AND pubkey_hash = p_pubkey_hash;
    RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."revoke_session_delegation"(uuid, text) FROM PUBLIC, "anon", "authenticated";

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

CREATE OR REPLACE FUNCTION public.rotate_delegated_realtime_grant (
  p_delegation_id     uuid,
  p_pubkey_hash       text,
  p_vault_id          uuid,
  p_purpose           text,
  p_previous_grant_id uuid,
  p_ttl_seconds       integer
)
  RETURNS TABLE (
    grant_id   uuid,
    vault_role text,
    expires_at timestamp with time zone
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    deadline timestamp with time zone;
    minted_id uuid;
BEGIN
    SELECT d.expires_at INTO deadline FROM public.session_delegations d
        WHERE d.id = p_delegation_id AND d.pubkey_hash = p_pubkey_hash AND d.vault_id = p_vault_id
          AND d.expires_at > clock_timestamp()
        FOR SHARE;
    IF NOT FOUND OR (p_previous_grant_id <> '00000000-0000-0000-0000-000000000000' AND NOT EXISTS (
        SELECT FROM public.realtime_grants WHERE id = p_previous_grant_id AND delegation_id = p_delegation_id
    )) THEN
        RAISE EXCEPTION 'delegated realtime grant denied' USING ERRCODE = '42501';
    END IF;

    SELECT g.grant_id INTO minted_id FROM public.rotate_realtime_grant(
        p_pubkey_hash, p_vault_id, p_purpose, p_previous_grant_id, p_ttl_seconds
    ) g;

    RETURN QUERY UPDATE public.realtime_grants g
        SET delegation_id = p_delegation_id, expires_at = LEAST(g.expires_at, deadline)
        WHERE g.id = minted_id RETURNING g.id, g.vault_role, g.expires_at;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."rotate_delegated_realtime_grant"(uuid, text, uuid, text, uuid, integer) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.rotate_realtime_grant (
  p_pubkey_hash       text,
  p_vault_id          uuid,
  p_purpose           text,
  p_previous_grant_id uuid,
  p_ttl_seconds       integer
)
  RETURNS TABLE (
    grant_id   uuid,
    vault_role text,
    expires_at timestamp with time zone
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION "public"."rotate_realtime_grant"(text, uuid, text, uuid, integer) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.save_vault_snapshot (
  p_vault_id       uuid,
  p_pubkey_hash    text,
  p_encrypted_data text,
  p_version_vector text,
  p_version        integer,
  p_hlc_timestamp  text,
  p_clock          jsonb,
  p_delegation_id  uuid    DEFAULT NULL::uuid,
  p_key_version    integer DEFAULT 1
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    saved_id uuid;
    next_revision bigint;
BEGIN
    -- Serialize writers before taking shared authorization locks. A transaction
    -- timestamp or UUID does not establish the order of concurrent replacements.
    PERFORM FROM public.vaults WHERE id = p_vault_id AND deleted_at IS NULL FOR NO KEY UPDATE;
    IF NOT public.lock_vault_write(p_vault_id, p_pubkey_hash, p_key_version, p_delegation_id) THEN
        RETURN NULL;
    END IF;
    IF NOT public.valid_loro_clock(p_clock) OR NOT EXISTS (
        SELECT FROM jsonb_each_text(p_clock) WHERE value::integer > 0
    ) THEN
        RAISE EXCEPTION 'invalid snapshot clock' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(max(s.revision), 0) + 1 INTO next_revision
        FROM public.vault_snapshots s WHERE s.vault_id = p_vault_id;
    SELECT s.id INTO saved_id FROM public.vault_snapshots s
        WHERE s.vault_id = p_vault_id AND s.encrypted_data = p_encrypted_data;

    IF saved_id IS NOT NULL THEN
        -- A retry gets a new server timestamp. Keep the original metadata and
        -- reject any attempt to change the recovery filter for the same bytes.
        IF EXISTS (SELECT FROM public.vault_snapshots s WHERE s.id = saved_id
                AND s.version_vector IS DISTINCT FROM p_version_vector)
            OR (SELECT jsonb_object_agg(v.peer_id, v.counter) FROM public.vault_snapshot_versions v
                WHERE v.vault_id = p_vault_id AND v.snapshot_id = saved_id) IS DISTINCT FROM p_clock THEN
            RAISE EXCEPTION 'snapshot identity conflict' USING ERRCODE = '23505';
        END IF;
        UPDATE public.vault_snapshots SET revision = next_revision
            WHERE id = saved_id AND revision < next_revision - 1;
        RETURN saved_id;
    END IF;

    INSERT INTO public.vault_snapshots (vault_id, encrypted_data, version_vector, version, hlc_timestamp, revision)
    VALUES (p_vault_id, p_encrypted_data, p_version_vector, p_version, p_hlc_timestamp, next_revision)
    RETURNING id INTO saved_id;
    INSERT INTO public.vault_peers (vault_id, peer_id)
        SELECT p_vault_id, key FROM jsonb_each(p_clock) ORDER BY key ON CONFLICT DO NOTHING;
    INSERT INTO public.vault_snapshot_versions (vault_id, snapshot_id, peer_id, counter)
        SELECT p_vault_id, saved_id, key, value::integer FROM jsonb_each_text(p_clock);

    DELETE FROM public.vault_snapshots WHERE vault_id = p_vault_id
        AND id IN (SELECT s.id FROM public.vault_snapshots s
            WHERE s.vault_id = p_vault_id ORDER BY s.revision DESC OFFSET 5);
    RETURN saved_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, jsonb, uuid, integer) FROM PUBLIC, "anon", "authenticated";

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

REVOKE ALL ON FUNCTION "public"."soft_delete_vault"(uuid, text) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.store_vault_ops (
  p_vault_id uuid,
  p_author   text,
  p_ops      jsonb
)
  RETURNS SETOF uuid
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
DECLARE
    inserted_ids uuid[];
BEGIN
    IF EXISTS (
        SELECT FROM jsonb_array_elements(p_ops) op
        WHERE jsonb_typeof(op->'ranges') IS DISTINCT FROM 'array' OR op->'ranges' = '[]'::jsonb
    ) THEN
        RAISE EXCEPTION 'missing operation ranges' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT FROM jsonb_array_elements(p_ops) op, jsonb_array_elements(op->'ranges') r
        WHERE jsonb_typeof(r->'peerId') IS DISTINCT FROM 'string'
           OR jsonb_typeof(r->'start') IS DISTINCT FROM 'number'
           OR jsonb_typeof(r->'end') IS DISTINCT FROM 'number'
           OR r->>'start' !~ '^[0-9]+$' OR r->>'end' !~ '^[0-9]+$'
           OR (r->>'end')::numeric > 2147483647
           OR (r->>'start')::numeric >= (r->>'end')::numeric
           OR r - 'peerId' - 'start' - 'end' <> '{}'::jsonb
    ) THEN
        RAISE EXCEPTION 'invalid operation range' USING ERRCODE = '22023';
    END IF;

    WITH inserted AS (
        INSERT INTO public.vault_updates (id, vault_id, encrypted_data, author_pubkey_hash)
            SELECT i.id, p_vault_id, i.encrypted_data, p_author
            FROM jsonb_to_recordset(p_ops) AS i(id uuid, encrypted_data text)
            ORDER BY i.id ON CONFLICT (id) DO NOTHING RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO inserted_ids FROM inserted;

    INSERT INTO public.vault_peers (vault_id, peer_id)
        SELECT DISTINCT p_vault_id, r->>'peerId'
        FROM jsonb_to_recordset(p_ops) AS i(id uuid, ranges jsonb)
        JOIN unnest(inserted_ids) AS added(id) USING (id)
        CROSS JOIN LATERAL jsonb_array_elements(i.ranges) r
        ORDER BY 2 ON CONFLICT DO NOTHING;
    INSERT INTO public.vault_update_ranges (vault_id, op_id, peer_id, start_counter, end_counter)
        SELECT p_vault_id, i.id, r->>'peerId', (r->>'start')::integer, (r->>'end')::integer
        FROM jsonb_to_recordset(p_ops) AS i(id uuid, ranges jsonb)
        JOIN unnest(inserted_ids) AS added(id) USING (id)
        CROSS JOIN LATERAL jsonb_array_elements(i.ranges) r;

    IF cardinality(inserted_ids) < jsonb_array_length(p_ops) AND EXISTS (
        SELECT FROM jsonb_to_recordset(p_ops) AS i(id uuid, encrypted_data text, ranges jsonb)
        WHERE NOT EXISTS (
            SELECT FROM public.vault_updates o
            WHERE o.id = i.id AND o.vault_id = p_vault_id AND o.author_pubkey_hash = p_author
                AND o.encrypted_data = i.encrypted_data
                AND (SELECT jsonb_agg(jsonb_build_object('peerId', r.peer_id, 'start', r.start_counter,
                        'end', r.end_counter) ORDER BY r.peer_id)
                     FROM public.vault_update_ranges r WHERE r.op_id = i.id)
                    = (SELECT jsonb_agg(item ORDER BY item->>'peerId') FROM jsonb_array_elements(i.ranges) item)
        )
    ) THEN
        RAISE EXCEPTION 'operation identity conflict' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT unnest(inserted_ids);
END;
$function$;

REVOKE ALL ON FUNCTION "public"."store_vault_ops"(uuid, text, jsonb) FROM PUBLIC, "anon", "authenticated", "service_role";

CREATE OR REPLACE FUNCTION public.valid_loro_clock (
  p_clock jsonb
)
  RETURNS boolean
  LANGUAGE sql
  IMMUTABLE
  SET search_path TO ''
  AS $function$
    SELECT CASE WHEN jsonb_typeof(p_clock) = 'object' THEN NOT EXISTS (
        SELECT FROM jsonb_each(p_clock) c
        WHERE c.key !~ '^(0|[1-9][0-9]{0,19})$'
           OR (length(c.key) = 20 AND c.key COLLATE "C" > '18446744073709551615')
           OR jsonb_typeof(c.value) <> 'number'
           OR c.value::text !~ '^[0-9]{1,10}$'
           OR (length(c.value::text) = 10 AND c.value::text COLLATE "C" > '2147483647')
    ) ELSE false END;
$function$;

REVOKE ALL ON FUNCTION "public"."valid_loro_clock"(jsonb) FROM PUBLIC, "anon", "authenticated", "service_role";

ALTER TABLE "public"."realtime_grants"
  ADD CONSTRAINT "realtime_grants_delegation_fkey" FOREIGN KEY (delegation_id) REFERENCES public.session_delegations(id) ON DELETE CASCADE;

ALTER TABLE "public"."session_delegations"
  ADD CONSTRAINT "session_delegations_membership_fkey" FOREIGN KEY (vault_id, pubkey_hash) REFERENCES public.vault_memberships(vault_id, pubkey_hash) ON DELETE CASCADE;

ALTER TABLE "public"."vault_snapshot_versions"
  ADD CONSTRAINT "vault_snapshot_versions_vault_id_peer_id_fkey" FOREIGN KEY (vault_id, peer_id) REFERENCES public.vault_peers(vault_id, peer_id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_snapshot_versions"
  ADD CONSTRAINT "vault_snapshot_versions_vault_id_snapshot_id_fkey" FOREIGN KEY (vault_id, snapshot_id) REFERENCES public.vault_snapshots(vault_id, id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_update_ranges"
  ADD CONSTRAINT "vault_update_ranges_vault_id_peer_id_fkey" FOREIGN KEY (vault_id, peer_id) REFERENCES public.vault_peers(vault_id, peer_id) ON DELETE RESTRICT;

ALTER TABLE "public"."vault_update_ranges"
  ADD CONSTRAINT "vault_update_ranges_op_id_fkey" FOREIGN KEY (op_id) REFERENCES public.vault_updates(id) ON DELETE RESTRICT;

ALTER TABLE "public"."realtime_grants"
  ADD CONSTRAINT "realtime_grants_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id);

ALTER TABLE "public"."vault_invites"
  ADD CONSTRAINT "vault_invites_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_memberships"
  ADD CONSTRAINT "vault_memberships_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_peers"
  ADD CONSTRAINT "vault_peers_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_snapshots"
  ADD CONSTRAINT "vault_snapshots_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_updates"
  ADD CONSTRAINT "vault_updates_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE RESTRICT;

ALTER TABLE "public"."vault_updates_legacy"
  ADD CONSTRAINT "vault_updates_legacy_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE RESTRICT;

CREATE INDEX idx_vault_invites_expires ON public.vault_invites USING btree (expires_at);

CREATE INDEX idx_vault_invites_vault_created ON public.vault_invites USING btree (vault_id, created_at DESC);

CREATE INDEX idx_vault_memberships_pubkey_vault ON public.vault_memberships USING btree (pubkey_hash, vault_id);

CREATE INDEX idx_vault_updates_vault_created_id ON public.vault_updates USING btree (vault_id, created_at, id);

CREATE INDEX idx_vault_updates_vault_created ON public.vault_updates_legacy USING btree (vault_id, created_at);

CREATE INDEX passkey_challenges_expires_at_idx ON public.passkey_challenges USING btree (expires_at);

CREATE INDEX passkey_credentials_pubkey_hash_idx ON public.passkey_credentials USING btree (pubkey_hash, created_at);

CREATE INDEX realtime_grants_active_membership_idx ON public.realtime_grants USING btree (vault_id, pubkey_hash, purpose, expires_at)
  WHERE (revoked_at IS NULL);

CREATE INDEX realtime_grants_delegation_idx ON public.realtime_grants USING btree (delegation_id)
  WHERE (delegation_id IS NOT NULL);

CREATE INDEX request_nonces_expires_at_idx ON public.request_nonces USING btree (expires_at);

CREATE INDEX session_delegations_membership_idx ON public.session_delegations USING btree (vault_id, pubkey_hash, expires_at);

CREATE INDEX vault_update_ranges_missing_idx ON public.vault_update_ranges USING btree (vault_id, peer_id, end_counter, op_id);

CREATE UNIQUE INDEX vault_updates_legacy_update_id_key ON public.vault_updates USING btree (legacy_update_id)
  WHERE (legacy_update_id IS NOT NULL);

CREATE TRIGGER invalidate_membership_sessions
  AFTER DELETE OR UPDATE OF encrypted_vault_key, ROLE, enc_public_key ON public.vault_memberships
  FOR EACH ROW
  EXECUTE FUNCTION public.invalidate_membership_sessions();

CREATE TRIGGER vault_update_ranges_append_only
  BEFORE DELETE OR UPDATE OR TRUNCATE ON public.vault_update_ranges
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.reject_vault_op_mutation();

CREATE TRIGGER vault_updates_append_only
  BEFORE DELETE OR UPDATE ON public.vault_updates
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_vault_op_mutation();

CREATE TRIGGER vault_updates_reject_truncate
  BEFORE TRUNCATE ON public.vault_updates
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.reject_vault_op_mutation();

CREATE POLICY "Direct API access denied" ON "public"."passkey_challenges"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Direct API access denied" ON "public"."passkey_credentials"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Direct API access denied" ON "public"."request_nonces"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Direct API access denied" ON "public"."user_data"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Direct API access denied" ON "public"."vault_invites"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Direct API access denied" ON "public"."vault_memberships"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Direct API access denied" ON "public"."vault_snapshots"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Exact live Realtime grant reads vault updates" ON "public"."vault_updates"
  FOR SELECT
  TO "authenticated"
  USING (((vault_id = public.current_realtime_vault_id()) AND public.realtime_grant_allows(vault_id, 'sync'::text)));

CREATE POLICY "Direct API access denied" ON "public"."vault_updates_legacy"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "Direct API access denied" ON "public"."vaults"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

CREATE POLICY "MoneyFlow private Realtime receives" ON "realtime"."messages"
  FOR SELECT
  TO "authenticated"
  USING (public.realtime_topic_allowed(realtime.topic(), EXTENSION));

CREATE POLICY "MoneyFlow private Realtime sends" ON "realtime"."messages"
  FOR INSERT
  TO "authenticated"
  WITH CHECK (public.realtime_topic_send_allowed(realtime.topic(), extension));

GRANT SELECT, INSERT ON TABLE realtime.messages TO authenticated;

ALTER PUBLICATION supabase_realtime OWNER TO postgres;
ALTER PUBLICATION "supabase_realtime" ADD TABLE "public"."vault_updates";

COMMENT ON COLUMN "public"."passkey_credentials"."wrapped_secret" IS 'Client-side ciphertext. The PRF-derived key that opens it never reaches the server.';

COMMENT ON COLUMN "public"."user_data"."pubkey_hash" IS 'BLAKE2b hash of user public key - server cannot reverse this';

COMMENT ON COLUMN "public"."vault_invites"."enc_public_key" IS 'Invitee X25519 public key (base64) to store in membership after redemption';

COMMENT ON COLUMN "public"."vault_invites"."invite_pubkey" IS 'Ephemeral pubkey derived from invite secret - unlinkable to invitee';

COMMENT ON COLUMN "public"."vault_memberships"."enc_public_key" IS 'User X25519 public key (base64) for vault re-keying when members are removed';

COMMENT ON COLUMN "public"."vault_memberships"."encrypted_vault_key" IS 'Vault encryption key wrapped with this user X25519 public key';

COMMENT ON COLUMN "public"."vault_snapshots"."encrypted_data" IS 'XChaCha20-Poly1305 encrypted Loro snapshot bytes (base64)';

COMMENT ON COLUMN "public"."vault_snapshots"."updated_at" IS 'When this snapshot was last updated';

COMMENT ON COLUMN "public"."vault_snapshots"."version_vector" IS 'Encoded Loro version vector for snapshot recovery.';

COMMENT ON COLUMN "public"."vault_updates"."author_pubkey_hash" IS 'BLAKE2b hash of the author public key';

COMMENT ON COLUMN "public"."vault_updates"."created_at" IS 'Server-assigned timestamp for consistent ordering';

COMMENT ON COLUMN "public"."vault_updates"."encrypted_data" IS 'XChaCha20-Poly1305 encrypted Loro update bytes (base64)';

COMMENT ON COLUMN "public"."vault_updates_legacy"."encrypted_data" IS 'XChaCha20-Poly1305 encrypted Loro update bytes (base64)';

COMMENT ON COLUMN "public"."vaults"."genesis_op_id" IS 'Immutable first operation recorded at creation. NULL for vaults whose complete operation history is unknown.';

COMMENT ON EXTENSION "pg_net" IS 'Async HTTP';

COMMENT ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) IS 'Consumes a challenge exactly once. Returns no rows for a replayed, expired or wrong-ceremony id.';

COMMENT ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) IS 'Atomically accepts one fresh nonce for a server-verified Ed25519 public-key hash.';

COMMENT ON FUNCTION "public"."cleanup_expired_invites"() IS 'Deletes expired vault invites. Run as postgres via pg_cron.';

COMMENT ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) IS 'Mints one short-lived single-use WebAuthn challenge.';

COMMENT ON TABLE "public"."passkey_challenges" IS 'Single-use server-minted WebAuthn challenges. A claimed row is deleted, never reusable.';

COMMENT ON TABLE "public"."passkey_credentials" IS 'WebAuthn credential metadata plus the client-encrypted wrapped master identity secret.';

COMMENT ON TABLE "public"."realtime_grants" IS 'Server-minted short-lived Realtime grants. Browser JWTs contain only the opaque grant id.';

COMMENT ON TABLE "public"."request_nonces" IS 'Short-lived replay claims for signatures whose public-key hash was derived after verification.';

COMMENT ON TABLE "public"."user_data" IS 'Verified public-key identity registry. Vault access and encrypted content live in vault-scoped tables.';

COMMENT ON TABLE "public"."vault_invites" IS 'Pending invitations. Invite secret shared via URL fragment (never sent to server).';

COMMENT ON TABLE "public"."vault_memberships" IS 'Maps users to vaults with role-based access.';

COMMENT ON TABLE "public"."vault_snapshots" IS 'Up to five distinct encrypted snapshots per vault, newest revision first.';

COMMENT ON TABLE "public"."vault_updates" IS 'All encrypted vault updates, stored forever. Server cannot decrypt data.';

COMMENT ON TABLE "public"."vault_updates_legacy" IS 'Read-only rollback quarantine. Every row is preserved in append-only vault_updates.';

COMMENT ON TABLE "public"."vaults" IS 'Vault metadata only. All financial data is in encrypted snapshots/updates.';

REVOKE ALL ON FUNCTION "public"."accept_vault_invite"(uuid, uuid, text, text, text, text, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."accept_vault_invite"(uuid, uuid, text, text, text, text, text, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."accept_vault_invite"(uuid, uuid, text, text, text, text, text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."append_vault_ops"(uuid, text, jsonb, integer, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."claim_passkey_challenge"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."claim_request_nonce"(text, text, bigint) TO "service_role";

REVOKE ALL ON FUNCTION "public"."cleanup_expired_invites"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."cleanup_expired_invites"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_passkey_challenge"(text, text, integer, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer, integer, timestamp WITH time zone) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer, integer, timestamp WITH time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer, integer, timestamp WITH time zone) TO "service_role";

REVOKE ALL ON FUNCTION "public"."create_vault_for_owner"(text, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_for_owner"(text, text, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."create_vault_invite"(uuid, text, text, text, text, text, integer, boolean, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_invite"(uuid, text, text, text, text, text, integer, boolean, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_invite"(uuid, text, text, text, text, text, integer, boolean, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."current_realtime_claims"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."current_realtime_claims"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."current_realtime_vault_id"() TO "authenticated";

REVOKE ALL ON FUNCTION "public"."current_realtime_vault_id"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."current_realtime_vault_id"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."invalidate_membership_sessions"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."invalidate_membership_sessions"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."leave_vault"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."leave_vault"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."leave_vault"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."lock_vault_write"(uuid, text, integer, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."lock_vault_write"(uuid, text, integer, uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."lookup_vault_invite"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."lookup_vault_invite"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."lookup_vault_invite"(text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_missing_ops"(text, uuid, jsonb, integer, uuid, timestamp WITH time zone, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_missing_ops"(text, uuid, jsonb, integer, uuid, timestamp WITH time zone, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_missing_ops"(text, uuid, jsonb, integer, uuid, timestamp WITH time zone, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_passkey_credentials"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_passkey_credentials"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_passkey_credentials"(text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_passkey_for_authentication"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_passkey_for_authentication"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_passkey_for_authentication"(text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean, jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean, jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_sync_totals"(text, uuid, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_totals"(text, uuid, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_totals"(text, uuid, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_user_identity"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_user_identity"(text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."read_vault_invites"(text, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_invites"(text, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_invites"(text, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_vault_members"(text, uuid, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_members"(text, uuid, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_members"(text, uuid, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_vault_memberships"(text, uuid, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_memberships"(text, uuid, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_memberships"(text, uuid, uuid) TO "service_role";

GRANT EXECUTE ON FUNCTION "public"."realtime_grant_allows"(uuid, text) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."realtime_grant_allows"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."realtime_grant_allows"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."realtime_topic_allowed"(text, text) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."realtime_topic_allowed"(text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."realtime_topic_allowed"(text, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."realtime_topic_send_allowed"(text, text) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."realtime_topic_send_allowed"(text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."realtime_topic_send_allowed"(text, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."record_passkey_authentication"(text, bigint) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."record_passkey_authentication"(text, bigint) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."record_passkey_authentication"(text, bigint) TO "service_role";

REVOKE ALL ON FUNCTION "public"."register_passkey_credential"(text, text, text, bigint, text[], text, boolean, text, text, smallint, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_passkey_credential"(text, text, text, bigint, text[], text, boolean, text, text, smallint, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_passkey_credential"(text, text, text, bigint, text[], text, boolean, text, text, smallint, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."register_user_identity"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_user_identity"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_user_identity"(text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."reject_vault_op_mutation"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."reject_vault_op_mutation"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."rekey_vault_members"(uuid, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."rekey_vault_members"(uuid, text, jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."remove_vault_member"(uuid, text, text, integer, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."remove_vault_member"(uuid, text, text, integer, text, jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."remove_vault_member"(uuid, text, text, integer, text, jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."resolve_session_delegation"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."resolve_session_delegation"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."resolve_session_delegation"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_delegated_realtime_grant"(uuid, text, uuid, text, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_delegated_realtime_grant"(uuid, text, uuid, text, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_delegated_realtime_grant"(uuid, text, uuid, text, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_passkey_credential"(text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_passkey_credential"(text, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_passkey_credential"(text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_realtime_grant"(text, uuid, text, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_realtime_grant"(text, uuid, text, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_realtime_grant"(text, uuid, text, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_session_delegation"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_session_delegation"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_session_delegation"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_vault_invite"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_vault_invite"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_vault_invite"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."rotate_delegated_realtime_grant"(uuid, text, uuid, text, uuid, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."rotate_delegated_realtime_grant"(uuid, text, uuid, text, uuid, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."rotate_delegated_realtime_grant"(uuid, text, uuid, text, uuid, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."rotate_realtime_grant"(text, uuid, text, uuid, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."rotate_realtime_grant"(text, uuid, text, uuid, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."rotate_realtime_grant"(text, uuid, text, uuid, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, jsonb, uuid, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, jsonb, uuid, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, jsonb, uuid, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."soft_delete_vault"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."soft_delete_vault"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."soft_delete_vault"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."store_vault_ops"(uuid, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."store_vault_ops"(uuid, text, jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."valid_loro_clock"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."valid_loro_clock"(jsonb) TO "postgres";

REVOKE ALL ON TABLE "public"."vault_updates" FROM "authenticated";

GRANT SELECT ON TABLE "public"."vault_updates" TO "authenticated";

-- A per-schema revoke cannot undo the global EXECUTE grant on future functions.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;

COMMIT;
