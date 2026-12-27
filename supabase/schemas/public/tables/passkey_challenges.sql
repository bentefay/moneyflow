CREATE TABLE "public"."passkey_challenges" (
  "id"          uuid                     NOT NULL DEFAULT gen_random_uuid(),
  "challenge"   text                     NOT NULL,
  "ceremony"    text                     NOT NULL,
  "pubkey_hash" text,
  "expires_at"  timestamp with time zone NOT NULL,
  "created_at"  timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "passkey_challenges_ceremony_check" CHECK ((ceremony = ANY (ARRAY['registration'::text, 'authentication'::text]))),
  CONSTRAINT "passkey_challenges_challenge_check" CHECK (((length(challenge) >= 16) AND (length(challenge) <= 256))),
  CONSTRAINT "passkey_challenges_pkey" PRIMARY KEY (id),
  CONSTRAINT "passkey_challenges_pubkey_hash_check" CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text))
);

ALTER TABLE "public"."passkey_challenges"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."passkey_challenges"
  FORCE ROW LEVEL SECURITY;

CREATE INDEX passkey_challenges_expires_at_idx ON public.passkey_challenges USING btree (expires_at);

CREATE POLICY "Direct API access denied" ON "public"."passkey_challenges"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON TABLE "public"."passkey_challenges" IS 'Single-use server-minted WebAuthn challenges. A claimed row is deleted, never reusable.';

REVOKE ALL ON TABLE "public"."passkey_challenges" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."passkey_challenges" TO "postgres";

REVOKE ALL ON TABLE "public"."passkey_challenges" FROM "service_role", "anon", "authenticated";
