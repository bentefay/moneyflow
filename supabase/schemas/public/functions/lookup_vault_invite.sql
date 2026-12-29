CREATE OR REPLACE FUNCTION public.lookup_vault_invite(p_invite_pubkey text)
RETURNS TABLE(id uuid, vault_id uuid, encrypted_vault_key text, role text, expires_at timestamp with time zone, sender_key text)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $function$
    SELECT i.id, i.vault_id, i.encrypted_vault_key, i.role, i.expires_at, m.enc_public_key
    FROM public.vault_invites i JOIN public.vault_memberships m
      ON m.vault_id = i.vault_id AND m.pubkey_hash = i.created_by
    JOIN public.vaults v ON v.id = i.vault_id
    WHERE i.invite_pubkey = p_invite_pubkey AND i.redemption_pubkey IS NOT NULL
      AND i.expires_at > clock_timestamp() AND v.deleted_at IS NULL
      AND m.role = 'owner' AND m.enc_public_key IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION public.lookup_vault_invite(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_vault_invite(text) TO service_role;
