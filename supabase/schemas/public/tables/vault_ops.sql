CREATE TABLE "public"."vault_ops" (
  "id"                           uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"                     uuid                     NOT NULL,
  "version_vector"               text                     NOT NULL,
  "encrypted_data"               text                     NOT NULL,
  "author_pubkey_hash"           text                     NOT NULL,
  "created_at"                   timestamp with time zone DEFAULT now(),
  "legacy_update_id"             uuid,
  "legacy_base_snapshot_version" integer,
  "legacy_hlc_timestamp"         text,
  CONSTRAINT "vault_ops_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_ops_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE RESTRICT
);

ALTER TABLE "public"."vault_ops"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_vault_ops_vault_created_id ON public.vault_ops USING btree (vault_id, created_at, id);

CREATE UNIQUE INDEX vault_ops_legacy_update_id_key ON public.vault_ops USING btree (legacy_update_id)
  WHERE (legacy_update_id IS NOT NULL);

CREATE TRIGGER vault_ops_append_only
  BEFORE DELETE OR UPDATE ON public.vault_ops
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_vault_op_mutation();

CREATE TRIGGER vault_ops_reject_truncate
  BEFORE TRUNCATE ON public.vault_ops
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.reject_vault_op_mutation();

CREATE POLICY "Exact live Realtime grant reads vault ops" ON "public"."vault_ops"
  FOR SELECT
  TO "authenticated"
  USING (((vault_id = public.current_realtime_vault_id()) AND public.realtime_grant_allows(vault_id, 'sync'::text)));

COMMENT ON COLUMN "public"."vault_ops"."author_pubkey_hash" IS 'BLAKE2b hash of the author public key';

COMMENT ON COLUMN "public"."vault_ops"."created_at" IS 'Server-assigned timestamp for consistent ordering';

COMMENT ON COLUMN "public"."vault_ops"."encrypted_data" IS 'XChaCha20-Poly1305 encrypted Loro update bytes (base64)';

COMMENT ON COLUMN "public"."vault_ops"."version_vector" IS 'Loro version vector as JSON string. Plaintext to enable server-side filtering without decryption.';

COMMENT ON TABLE "public"."vault_ops" IS 'All vault CRDT operations, stored forever. Server cannot decrypt data.';

REVOKE ALL ON TABLE "public"."vault_ops" FROM "authenticated";

GRANT SELECT ON TABLE "public"."vault_ops" TO "authenticated";

REVOKE ALL ON TABLE "public"."vault_ops" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_ops" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_ops" FROM "service_role";

REVOKE ALL ON TABLE "public"."vault_ops" FROM "anon";
