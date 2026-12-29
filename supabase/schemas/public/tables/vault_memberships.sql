CREATE TABLE "public"."vault_memberships" (
  "id"                  uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"            uuid                     NOT NULL,
  "pubkey_hash"         text                     NOT NULL,
  "encrypted_vault_key" text                     NOT NULL,
  "role"                text                     NOT NULL,
  "created_at"          timestamp with time zone DEFAULT now(),
  "enc_public_key"      text,
  CONSTRAINT "vault_memberships_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_memberships_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'member'::text]))),
  CONSTRAINT "vault_memberships_vault_id_pubkey_hash_key" UNIQUE (vault_id, pubkey_hash),
  CONSTRAINT "vault_memberships_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE
);

ALTER TABLE "public"."vault_memberships"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_vault_memberships_pubkey_vault ON public.vault_memberships USING btree (pubkey_hash, vault_id);

CREATE POLICY "Direct API access denied" ON "public"."vault_memberships"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON COLUMN "public"."vault_memberships"."enc_public_key" IS 'User X25519 public key (base64) for vault re-keying when members are removed';

COMMENT ON COLUMN "public"."vault_memberships"."encrypted_vault_key" IS 'Vault encryption key wrapped with this user X25519 public key';

COMMENT ON TABLE "public"."vault_memberships" IS 'Maps users to vaults with role-based access.';

REVOKE ALL ON TABLE "public"."vault_memberships" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_memberships" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_memberships" FROM "service_role";

GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE "public"."vault_memberships" TO "service_role";

REVOKE ALL ON TABLE "public"."vault_memberships" FROM "anon", "authenticated";

CREATE TRIGGER invalidate_membership_sessions
  AFTER DELETE OR UPDATE OF encrypted_vault_key, role, enc_public_key ON public.vault_memberships
  FOR EACH ROW EXECUTE FUNCTION public.invalidate_membership_sessions();
