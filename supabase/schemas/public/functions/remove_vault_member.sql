CREATE OR REPLACE FUNCTION public.remove_vault_member(
    p_vault_id uuid, p_owner_pubkey_hash text, p_target_pubkey_hash text,
    p_expected_key_version integer, p_encrypted_previous_vault_key text, p_member_keys jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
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
REVOKE ALL ON FUNCTION public.remove_vault_member(uuid,text,text,integer,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_vault_member(uuid,text,text,integer,text,jsonb) TO service_role;
