CREATE TABLE "public"."passkey_credentials" (
  "credential_id"  text                     NOT NULL,
  "pubkey_hash"    text                     NOT NULL,
  "public_key"     text                     NOT NULL,
  "counter"        bigint                   NOT NULL DEFAULT 0,
  "transports"     text[]                   NOT NULL DEFAULT '{}'::text[],
  "aaguid"         text,
  "backed_up"      boolean                  NOT NULL DEFAULT false,
  "device_type"    text                     NOT NULL DEFAULT 'singleDevice'::text,
  "wrapped_secret" text                     NOT NULL,
  "wrap_version"   smallint                 NOT NULL DEFAULT 1,
  "label"          text                     NOT NULL DEFAULT ''::text,
  "created_at"     timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "last_used_at"   timestamp with time zone,
  CONSTRAINT "passkey_credentials_counter_check" CHECK ((counter >= 0)),
  CONSTRAINT "passkey_credentials_credential_id_check" CHECK (((length(credential_id) >= 16) AND (length(credential_id) <= 1023))),
  CONSTRAINT "passkey_credentials_device_type_check" CHECK ((device_type = ANY (ARRAY['singleDevice'::text, 'multiDevice'::text]))),
  CONSTRAINT "passkey_credentials_label_check" CHECK ((length(label) <= 64)),
  CONSTRAINT "passkey_credentials_pkey" PRIMARY KEY (credential_id),
  CONSTRAINT "passkey_credentials_pubkey_hash_check" CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text)),
  CONSTRAINT "passkey_credentials_public_key_check" CHECK (((length(public_key) >= 16) AND (length(public_key) <= 4096))),
  CONSTRAINT "passkey_credentials_wrap_version_check" CHECK ((wrap_version > 0)),
  CONSTRAINT "passkey_credentials_wrapped_secret_check" CHECK (((length(wrapped_secret) >= 32) AND (length(wrapped_secret) <= 4096)))
);

ALTER TABLE "public"."passkey_credentials"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."passkey_credentials"
  FORCE ROW LEVEL SECURITY;

CREATE INDEX passkey_credentials_pubkey_hash_idx ON public.passkey_credentials USING btree (pubkey_hash, created_at);

CREATE POLICY "Direct API access denied" ON "public"."passkey_credentials"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON COLUMN "public"."passkey_credentials"."wrapped_secret" IS 'Client-side ciphertext. The PRF-derived key that opens it never reaches the server.';

COMMENT ON TABLE "public"."passkey_credentials" IS 'WebAuthn credential metadata plus the client-encrypted wrapped master identity secret.';

REVOKE ALL ON TABLE "public"."passkey_credentials" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."passkey_credentials" TO "postgres";

REVOKE ALL ON TABLE "public"."passkey_credentials" FROM "service_role";

GRANT SELECT ON TABLE "public"."passkey_credentials" TO "service_role";

REVOKE ALL ON TABLE "public"."passkey_credentials" FROM "anon", "authenticated";
