CREATE OR REPLACE FUNCTION public.create_vault_with_genesis(
    p_owner_pubkey_hash text, p_encrypted_vault_key text, p_enc_public_key text,
    p_operation_id uuid, p_encrypted_data text, p_version_vector text, p_ranges jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
    created_vault_id uuid;
BEGIN
    IF p_operation_id IS NULL OR COALESCE(length(p_encrypted_data), 0) = 0
        OR COALESCE(length(p_version_vector), 0) = 0 THEN
        RAISE EXCEPTION 'missing initial operation' USING ERRCODE = '22023';
    END IF;

    created_vault_id := public.create_vault_for_owner(
        p_owner_pubkey_hash, p_encrypted_vault_key, p_enc_public_key
    );
    -- A duplicate ID must abort the whole transaction, even when the ciphertext matches.
    PERFORM public.store_vault_ops(created_vault_id, p_owner_pubkey_hash, jsonb_build_array(
        jsonb_build_object('id', p_operation_id, 'encrypted_data', p_encrypted_data,
            'version_vector', p_version_vector, 'ranges', p_ranges)));
    IF NOT FOUND THEN
        RAISE EXCEPTION 'operation identity conflict' USING ERRCODE = '23505';
    END IF;
    UPDATE public.vaults SET genesis_op_id = p_operation_id WHERE id = created_vault_id;
    RETURN created_vault_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_vault_with_genesis(text,text,text,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_vault_with_genesis(text,text,text,uuid,text,text,jsonb) TO service_role;
