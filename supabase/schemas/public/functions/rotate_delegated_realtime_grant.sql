CREATE OR REPLACE FUNCTION public.rotate_delegated_realtime_grant(
    p_delegation_id uuid, p_pubkey_hash text, p_vault_id uuid, p_purpose text,
    p_previous_grant_id uuid, p_ttl_seconds integer
) RETURNS TABLE(grant_id uuid, vault_role text, expires_at timestamp with time zone)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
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

REVOKE ALL ON FUNCTION public.rotate_delegated_realtime_grant(uuid,text,uuid,text,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_delegated_realtime_grant(uuid,text,uuid,text,uuid,integer) TO service_role;
