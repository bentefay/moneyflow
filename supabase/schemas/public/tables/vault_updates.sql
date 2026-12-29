CREATE TABLE "public"."vault_updates" (
  "id"                           uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"                     uuid                     NOT NULL,
  "encrypted_data"               text                     NOT NULL,
  "author_pubkey_hash"           text                     NOT NULL,
  "created_at"                   timestamp with time zone DEFAULT now(),
  "legacy_update_id"             uuid,
  "legacy_base_snapshot_version" integer,
  "legacy_hlc_timestamp"         text,
  CONSTRAINT "vault_updates_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_updates_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE RESTRICT
);

ALTER TABLE "public"."vault_updates"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_vault_updates_vault_created_id ON public.vault_updates USING btree (vault_id, created_at, id);

CREATE UNIQUE INDEX vault_updates_legacy_update_id_key ON public.vault_updates USING btree (legacy_update_id)
  WHERE (legacy_update_id IS NOT NULL);

CREATE TRIGGER vault_updates_append_only
  BEFORE DELETE OR UPDATE ON public.vault_updates
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_vault_op_mutation();

CREATE TRIGGER vault_updates_reject_truncate
  BEFORE TRUNCATE ON public.vault_updates
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.reject_vault_op_mutation();

CREATE POLICY "Exact live Realtime grant reads vault updates" ON "public"."vault_updates"
  FOR SELECT
  TO "authenticated"
  USING (((vault_id = public.current_realtime_vault_id()) AND public.realtime_grant_allows(vault_id, 'sync'::text)));

COMMENT ON COLUMN "public"."vault_updates"."author_pubkey_hash" IS 'BLAKE2b hash of the author public key';

COMMENT ON COLUMN "public"."vault_updates"."created_at" IS 'Server-assigned timestamp for consistent ordering';

COMMENT ON COLUMN "public"."vault_updates"."encrypted_data" IS 'XChaCha20-Poly1305 encrypted Loro update bytes (base64)';

COMMENT ON TABLE "public"."vault_updates" IS 'All encrypted vault updates, stored forever. Server cannot decrypt data.';

REVOKE ALL ON TABLE "public"."vault_updates" FROM "authenticated";

GRANT SELECT ON TABLE "public"."vault_updates" TO "authenticated";

REVOKE ALL ON TABLE "public"."vault_updates" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_updates" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_updates" FROM "service_role";

REVOKE ALL ON TABLE "public"."vault_updates" FROM "anon";
