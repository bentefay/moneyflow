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
  "revision" bigint NOT NULL,
  UNIQUE (vault_id, revision),
  UNIQUE (vault_id, id),
  CONSTRAINT "vault_snapshots_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE
);

ALTER TABLE "public"."vault_snapshots"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vault_snapshots FORCE ROW LEVEL SECURITY;

CREATE POLICY "Direct API access denied" ON "public"."vault_snapshots"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON COLUMN "public"."vault_snapshots"."encrypted_data" IS 'XChaCha20-Poly1305 encrypted Loro snapshot bytes (base64)';

COMMENT ON COLUMN "public"."vault_snapshots"."updated_at" IS 'When this snapshot was last updated';

COMMENT ON COLUMN "public"."vault_snapshots"."version_vector" IS 'Encoded Loro version vector for snapshot recovery.';

COMMENT ON TABLE "public"."vault_snapshots" IS 'Up to five distinct encrypted snapshots per vault, newest revision first.';

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_snapshots" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "service_role";

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "anon", "authenticated";
