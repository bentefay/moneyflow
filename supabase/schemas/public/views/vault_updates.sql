CREATE VIEW "public"."vault_updates" WITH (security_invoker=true) AS  SELECT id,
    vault_id,
    COALESCE(legacy_base_snapshot_version, 0) AS base_snapshot_version,
    COALESCE(legacy_hlc_timestamp, version_vector) AS hlc_timestamp,
    encrypted_data,
    author_pubkey_hash,
    created_at
   FROM public.vault_ops;

CREATE TRIGGER vault_updates_compatibility_insert
  INSTEAD OF INSERT ON public.vault_updates
  FOR EACH ROW
  EXECUTE FUNCTION public.route_legacy_vault_update();

COMMENT ON VIEW "public"."vault_updates" IS 'Rolling-server compatibility view backed only by permanent vault_ops.';

REVOKE ALL ON TABLE "public"."vault_updates" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_updates" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_updates" FROM "service_role";

GRANT INSERT, SELECT ON TABLE "public"."vault_updates" TO "service_role";

REVOKE ALL ON TABLE "public"."vault_updates" FROM "anon", "authenticated";
