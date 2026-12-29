SET local check_function_bodies = off;

DROP FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer, integer);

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

REVOKE ALL ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer, integer, timestamp WITH time zone) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer, integer, timestamp WITH time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_session_delegation"(text, uuid, text, text, integer, integer, timestamp WITH time zone) TO "service_role";
