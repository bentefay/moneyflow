CREATE TABLE "public"."request_nonces" (
  "pubkey_hash"          text                     NOT NULL,
  "nonce"                text                     NOT NULL,
  "request_timestamp_ms" bigint                   NOT NULL,
  "expires_at"           timestamp with time zone NOT NULL,
  CONSTRAINT "request_nonces_nonce_check" CHECK (((length(nonce) >= 40) AND (length(nonce) <= 64))),
  CONSTRAINT "request_nonces_pkey" PRIMARY KEY (pubkey_hash, nonce),
  CONSTRAINT "request_nonces_pubkey_hash_check" CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text))
);

ALTER TABLE "public"."request_nonces"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX request_nonces_expires_at_idx ON public.request_nonces USING btree (expires_at);

CREATE POLICY "Direct API access denied" ON "public"."request_nonces"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON TABLE "public"."request_nonces" IS 'Short-lived replay claims for signatures whose public-key hash was derived after verification.';

REVOKE ALL ON TABLE "public"."request_nonces" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."request_nonces" TO "postgres";

REVOKE ALL ON TABLE "public"."request_nonces" FROM "service_role", "anon", "authenticated";
