CREATE TABLE "public"."vault_updates_legacy" (
  "id"                    uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"              uuid                     NOT NULL,
  "base_snapshot_version" integer                  NOT NULL,
  "hlc_timestamp"         text                     NOT NULL,
  "encrypted_data"        text                     NOT NULL,
  "author_pubkey_hash"    text                     NOT NULL,
  "created_at"            timestamp with time zone DEFAULT now(),
  CONSTRAINT "vault_updates_legacy_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_updates_legacy_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE RESTRICT
);

ALTER TABLE "public"."vault_updates_legacy"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_vault_updates_vault_created ON public.vault_updates_legacy USING btree (vault_id, created_at);

CREATE POLICY "Direct API access denied" ON "public"."vault_updates_legacy"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON COLUMN "public"."vault_updates_legacy"."encrypted_data" IS 'XChaCha20-Poly1305 encrypted Loro update bytes (base64)';

COMMENT ON TABLE "public"."vault_updates_legacy" IS 'Read-only rollback quarantine. Every row is preserved in append-only vault_updates.';

REVOKE ALL ON TABLE "public"."vault_updates_legacy" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_updates_legacy" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_updates_legacy" FROM "service_role", "anon", "authenticated";
