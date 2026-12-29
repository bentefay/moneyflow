CREATE OR REPLACE FUNCTION public.read_vault_invites(p_pubkey_hash text, p_vault_id uuid)
RETURNS TABLE(id uuid, role text, expires_at timestamptz, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $function$
    SELECT i.id, i.role, i.expires_at, i.created_at FROM public.vault_invites i
    WHERE i.vault_id=p_vault_id AND i.redemption_pubkey IS NOT NULL AND EXISTS (
        SELECT FROM public.read_vault_memberships(p_pubkey_hash,p_vault_id) m WHERE m.role='owner'
    );
$function$;

REVOKE ALL ON FUNCTION public.read_vault_invites(text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_vault_invites(text,uuid) TO service_role;
