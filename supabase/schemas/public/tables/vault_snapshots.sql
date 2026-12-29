CREATE TABLE "public"."vault_snapshots" (
  "id"             uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"       uuid                     NOT NULL,
  "version"        integer                  NOT NULL,
  "hlc_timestamp"  text                     NOT NULL,
  "encrypted_data" text                     NOT NULL,
  "created_at"     timestamp with time zone DEFAULT now(),
  "version_vector" text                     NOT NULL,
  "updated_at"     timestamp with time zone DEFAULT now(),
  CONSTRAINT "vault_snapshots_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_snapshots_vault_id_unique" UNIQUE (vault_id),
  CONSTRAINT "vault_snapshots_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE
);

ALTER TABLE "public"."vault_snapshots"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_vault_snapshots_vault_updated ON public.vault_snapshots USING btree (vault_id, updated_at DESC);

CREATE POLICY "Direct API access denied" ON "public"."vault_snapshots"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON COLUMN "public"."vault_snapshots"."encrypted_data" IS 'XChaCha20-Poly1305 encrypted Loro snapshot bytes (base64)';

COMMENT ON COLUMN "public"."vault_snapshots"."updated_at" IS 'When this snapshot was last updated';

COMMENT ON COLUMN "public"."vault_snapshots"."version_vector" IS 'Loro version vector as JSON string. Plaintext for server-side filtering.';

COMMENT ON TABLE "public"."vault_snapshots" IS 'Latest shallow snapshot per vault for fast cold start. Client creates and uploads when threshold exceeded.';

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_snapshots" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "service_role";

GRANT SELECT ON TABLE "public"."vault_snapshots" TO "service_role";

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "anon", "authenticated";

CREATE TRIGGER archive_vault_snapshot
    AFTER UPDATE ON public.vault_snapshots
    FOR EACH ROW WHEN (OLD.encrypted_data IS DISTINCT FROM NEW.encrypted_data)
    EXECUTE FUNCTION public.archive_vault_snapshot();
