CREATE TABLE "public"."user_data" (
  "pubkey_hash" text                     NOT NULL,
  "updated_at"  timestamp with time zone DEFAULT now(),
  CONSTRAINT "user_data_pkey" PRIMARY KEY (pubkey_hash)
);

ALTER TABLE "public"."user_data"
  ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Direct API access denied" ON "public"."user_data"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON COLUMN "public"."user_data"."pubkey_hash" IS 'BLAKE2b hash of user public key - server cannot reverse this';

COMMENT ON TABLE "public"."user_data" IS 'Verified public-key identity registry. Vault access and encrypted content live in vault-scoped tables.';

REVOKE ALL ON TABLE "public"."user_data" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."user_data" TO "postgres";

REVOKE ALL ON TABLE "public"."user_data" FROM "service_role";

GRANT INSERT, SELECT ON TABLE "public"."user_data" TO "service_role";

REVOKE ALL ON TABLE "public"."user_data" FROM "anon", "authenticated";
