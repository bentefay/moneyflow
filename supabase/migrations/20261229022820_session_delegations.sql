SET local check_function_bodies = off;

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

REVOKE ALL ON TABLE "public"."session_delegations" FROM "service_role", "anon", "authenticated";

ALTER TABLE "public"."realtime_grants"
  ADD COLUMN "delegation_id" uuid;

CREATE OR REPLACE FUNCTION public.create_session_delegation (
  p_pubkey_hash         text,
  p_vault_id            uuid,
  p_session_pubkey_hash text,
  p_encrypted_vault_key text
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
    -- Never issue against a deleted vault. Membership removal cascades to all sessions.
    PERFORM 1 FROM public.vault_memberships m JOIN public.vaults v ON v.id = m.vault_id
        WHERE m.pubkey_hash = p_pubkey_hash AND m.vault_id = p_vault_id AND v.deleted_at IS NULL
        FOR SHARE OF m, v;
    IF NOT FOUND THEN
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

REVOKE ALL ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text) FROM PUBLIC, "anon", "authenticated";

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

ALTER TABLE "public"."session_delegations"
  ADD CONSTRAINT "session_delegations_membership_fkey" FOREIGN KEY (vault_id, pubkey_hash) REFERENCES public.vault_memberships(vault_id, pubkey_hash) ON DELETE CASCADE;

ALTER TABLE "public"."realtime_grants"
  ADD CONSTRAINT "realtime_grants_delegation_fkey" FOREIGN KEY (delegation_id) REFERENCES public.session_delegations(id) ON DELETE CASCADE;

CREATE INDEX realtime_grants_delegation_idx ON public.realtime_grants USING btree (delegation_id)
  WHERE (delegation_id IS NOT NULL);

CREATE INDEX session_delegations_membership_idx ON public.session_delegations USING btree (vault_id, pubkey_hash, expires_at);

REVOKE ALL ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."resolve_session_delegation"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."resolve_session_delegation"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."resolve_session_delegation"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_delegated_realtime_grant"(uuid, text, uuid, text, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_delegated_realtime_grant"(uuid, text, uuid, text, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_delegated_realtime_grant"(uuid, text, uuid, text, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."revoke_session_delegation"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_session_delegation"(uuid, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."revoke_session_delegation"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."rotate_delegated_realtime_grant"(uuid, text, uuid, text, uuid, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."rotate_delegated_realtime_grant"(uuid, text, uuid, text, uuid, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."rotate_delegated_realtime_grant"(uuid, text, uuid, text, uuid, integer) TO "service_role";

REVOKE ALL ON TABLE "public"."session_delegations" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."session_delegations" TO "postgres";
