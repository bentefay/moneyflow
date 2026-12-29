-- Install scoped reads before switching application instances.
SET local check_function_bodies = off;

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON SEQUENCES FROM "service_role";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON FUNCTIONS FROM "service_role";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" REVOKE ALL ON TABLES FROM "service_role";

CREATE OR REPLACE FUNCTION public.read_sync_ops (
  p_pubkey_hash   text,
  p_vault_id      uuid,
  p_offset        integer,
  p_limit         integer,
  p_delegation_id uuid    DEFAULT NULL::uuid,
  p_ids           uuid[]  DEFAULT NULL::uuid[]
)
  RETURNS TABLE (
    id                 uuid,
    version_vector     text,
    author_pubkey_hash text,
    created_at         timestamp with time zone,
    encrypted_data     text,
    byte_count         integer,
    total_count        bigint
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    row_count_at_start bigint;
BEGIN
    IF p_vault_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
        WHERE m.vault_id = p_vault_id
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    IF p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000
       OR cardinality(p_ids) > 100 THEN
        RAISE EXCEPTION 'invalid operation page' USING ERRCODE = '22023';
    END IF;

    IF p_ids IS NULL THEN
        IF p_offset = 0 THEN
            SELECT count(*) INTO row_count_at_start FROM public.vault_ops o WHERE o.vault_id = p_vault_id;
        END IF;
        RETURN QUERY
        SELECT o.id, o.version_vector, o.author_pubkey_hash, o.created_at,
               NULL::text, octet_length(o.encrypted_data), row_count_at_start
        FROM public.vault_ops o
        WHERE o.vault_id = p_vault_id
        ORDER BY o.created_at, o.id LIMIT p_limit OFFSET p_offset;
    ELSE
        IF p_offset = 0 THEN
            SELECT count(*) INTO row_count_at_start FROM public.vault_ops o
            WHERE o.vault_id = p_vault_id AND o.id = ANY(p_ids);
        END IF;
        RETURN QUERY
        SELECT o.id, NULL::text, NULL::text, NULL::timestamptz,
               o.encrypted_data, octet_length(o.encrypted_data), row_count_at_start
        FROM public.vault_ops o
        WHERE o.vault_id = p_vault_id AND o.id = ANY(p_ids)
        ORDER BY o.id LIMIT p_limit OFFSET p_offset;
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_sync_ops"(text, uuid, integer, integer, uuid, uuid[]) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_sync_snapshot (
  p_pubkey_hash   text,
  p_vault_id      uuid,
  p_delegation_id uuid    DEFAULT NULL::uuid,
  p_index         integer DEFAULT '-1'::integer,
  p_include_data  boolean DEFAULT false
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
        WHERE s.vault_id = p_vault_id;
    ELSIF p_index BETWEEN 0 AND 3 THEN
        RETURN QUERY
        SELECT NULL::uuid, NULL::integer, NULL::text, CASE WHEN p_include_data THEN h.encrypted_data END,
               NULL::timestamptz, h.version_vector, NULL::timestamptz
        FROM public.vault_snapshot_history h
        WHERE h.vault_id = p_vault_id
        ORDER BY h.id DESC LIMIT 1 OFFSET p_index;
    ELSE
        RAISE EXCEPTION 'invalid recovery index' USING ERRCODE = '22023';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean) FROM PUBLIC, "anon", "authenticated";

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

CREATE TRIGGER vault_ops_reject_truncate
  BEFORE TRUNCATE ON public.vault_ops
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.reject_vault_op_mutation();

COMMENT ON FUNCTION "public"."cleanup_expired_invites"() IS 'Deletes expired vault invites. Run as postgres via pg_cron.';

REVOKE ALL ON FUNCTION "public"."read_sync_ops"(text, uuid, integer, integer, uuid, uuid[]) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_ops"(text, uuid, integer, integer, uuid, uuid[]) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_ops"(text, uuid, integer, integer, uuid, uuid[]) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_vault_invites"(text, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_invites"(text, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_invites"(text, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_vault_members"(text, uuid, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_members"(text, uuid, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_members"(text, uuid, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_vault_memberships"(text, uuid, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_memberships"(text, uuid, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_vault_memberships"(text, uuid, uuid) TO "service_role";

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

REVOKE ALL ON FUNCTION "public"."read_user_identity"(text) FROM PUBLIC, "anon", "authenticated";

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

REVOKE ALL ON FUNCTION "public"."read_passkey_credentials"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_passkey_credentials"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_passkey_credentials"(text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_passkey_for_authentication"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_passkey_for_authentication"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_passkey_for_authentication"(text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_user_identity"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_user_identity"(text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."read_user_identity"(text) FROM "service_role";

REVOKE ALL ON FUNCTION "public"."register_user_identity"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_user_identity"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_user_identity"(text) TO "service_role";
