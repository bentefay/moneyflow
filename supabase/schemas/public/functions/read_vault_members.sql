CREATE OR REPLACE FUNCTION public.read_vault_members(p_pubkey_hash text, p_vault_id uuid, p_delegation_id uuid DEFAULT NULL)
RETURNS TABLE(pubkey_hash text, role text, created_at timestamptz, enc_public_key text)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $function$
    SELECT m.pubkey_hash, m.role, m.created_at, m.enc_public_key
    FROM public.vault_memberships m
    WHERE m.vault_id=p_vault_id AND EXISTS (
        SELECT FROM public.read_vault_memberships(p_pubkey_hash,p_vault_id,p_delegation_id)
    );
$function$;

REVOKE ALL ON FUNCTION public.read_vault_members(text,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_vault_members(text,uuid,uuid) TO service_role;
