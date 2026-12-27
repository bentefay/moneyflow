CREATE OR REPLACE FUNCTION public.route_legacy_vault_update()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
DECLARE
    inserted_id uuid := COALESCE(NEW.id, extensions.uuid_generate_v4());
BEGIN
    INSERT INTO public.vault_ops (
        id,
        vault_id,
        version_vector,
        encrypted_data,
        author_pubkey_hash,
        created_at,
        legacy_base_snapshot_version,
        legacy_hlc_timestamp
    ) VALUES (
        inserted_id,
        NEW.vault_id,
        NEW.hlc_timestamp,
        NEW.encrypted_data,
        NEW.author_pubkey_hash,
        COALESCE(NEW.created_at, clock_timestamp()),
        NEW.base_snapshot_version,
        NEW.hlc_timestamp
    );

    NEW.id := inserted_id;
    NEW.created_at := COALESCE(NEW.created_at, clock_timestamp());
    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."route_legacy_vault_update"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."route_legacy_vault_update"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."route_legacy_vault_update"() FROM PUBLIC, "service_role", "anon", "authenticated";
