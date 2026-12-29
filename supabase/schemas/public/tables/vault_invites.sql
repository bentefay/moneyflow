CREATE TABLE "public"."vault_invites" (
  "id"                  uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "vault_id"            uuid                     NOT NULL,
  "invite_pubkey"       text                     NOT NULL,
  "redemption_pubkey"   text,
  "encrypted_vault_key" text                     NOT NULL,
  "role"                text                     NOT NULL,
  "created_by"          text                     NOT NULL,
  "expires_at"          timestamp with time zone NOT NULL,
  "created_at"          timestamp with time zone DEFAULT now(),
  "enc_public_key"      text,
  CONSTRAINT "vault_invites_invite_pubkey_key" UNIQUE (invite_pubkey),
  CONSTRAINT "vault_invites_pkey" PRIMARY KEY (id),
  CONSTRAINT "vault_invites_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'member'::text]))),
  CONSTRAINT "vault_invites_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE
);

ALTER TABLE "public"."vault_invites"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_vault_invites_expires ON public.vault_invites USING btree (expires_at);

CREATE INDEX idx_vault_invites_vault_created ON public.vault_invites USING btree (vault_id, created_at DESC);

CREATE POLICY "Direct API access denied" ON "public"."vault_invites"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON COLUMN "public"."vault_invites"."enc_public_key" IS 'Invitee X25519 public key (base64) to store in membership after redemption';

COMMENT ON COLUMN "public"."vault_invites"."invite_pubkey" IS 'Ephemeral pubkey derived from invite secret - unlinkable to invitee';

COMMENT ON TABLE "public"."vault_invites" IS 'Pending invitations. Invite secret shared via URL fragment (never sent to server).';

REVOKE ALL ON TABLE "public"."vault_invites" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_invites" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_invites" FROM "service_role";

GRANT SELECT ON TABLE "public"."vault_invites" TO "service_role";

REVOKE ALL ON TABLE "public"."vault_invites" FROM "anon", "authenticated";
