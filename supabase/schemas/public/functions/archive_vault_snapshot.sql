CREATE OR REPLACE FUNCTION public.archive_vault_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    -- The current snapshot row serializes replacements. If a client restores a prior
    -- ciphertext, remove that copy before archiving its predecessor.
    DELETE FROM public.vault_snapshot_history h
        WHERE h.vault_id = OLD.vault_id AND h.encrypted_data = NEW.encrypted_data;

    INSERT INTO public.vault_snapshot_history (vault_id, encrypted_data, version_vector)
        VALUES (OLD.vault_id, OLD.encrypted_data, OLD.version_vector);

    DELETE FROM public.vault_snapshot_history h WHERE h.id IN (
        SELECT id FROM public.vault_snapshot_history
        WHERE vault_id = OLD.vault_id ORDER BY id DESC OFFSET 4
    );
    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.archive_vault_snapshot() FROM PUBLIC, anon, authenticated, service_role;
