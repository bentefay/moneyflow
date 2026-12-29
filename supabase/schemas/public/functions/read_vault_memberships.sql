CREATE OR REPLACE FUNCTION public.read_vault_memberships(p_pubkey_hash text, p_vault_id uuid DEFAULT NULL, p_delegation_id uuid DEFAULT NULL)
RETURNS TABLE(vault_id uuid, role text, encrypted_vault_key text, created_at timestamptz,
    vault_created_at timestamptz, key_version integer, key_history jsonb, genesis_op_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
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

REVOKE ALL ON FUNCTION public.read_vault_memberships(text,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_vault_memberships(text,uuid,uuid) TO service_role;
