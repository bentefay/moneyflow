CREATE OR REPLACE FUNCTION public.save_vault_snapshot(
    p_vault_id uuid, p_pubkey_hash text, p_encrypted_data text,
    p_version_vector text, p_version integer, p_hlc_timestamp text,
    p_delegation_id uuid DEFAULT NULL, p_key_version integer DEFAULT 1
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
    snapshot_id uuid;
BEGIN
    IF NOT public.lock_vault_write(p_vault_id, p_pubkey_hash, p_key_version, p_delegation_id) THEN
        RETURN NULL;
    END IF;
    INSERT INTO public.vault_snapshots (vault_id, encrypted_data, version_vector, version, hlc_timestamp)
    VALUES (p_vault_id, p_encrypted_data, p_version_vector, p_version, p_hlc_timestamp)
    ON CONFLICT (vault_id) DO UPDATE SET
        encrypted_data = EXCLUDED.encrypted_data, version_vector = EXCLUDED.version_vector,
        version = EXCLUDED.version, hlc_timestamp = EXCLUDED.hlc_timestamp, updated_at = clock_timestamp()
    RETURNING id INTO snapshot_id;
    RETURN snapshot_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_vault_snapshot(uuid,text,text,text,integer,text,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_vault_snapshot(uuid,text,text,text,integer,text,uuid,integer) TO service_role;
