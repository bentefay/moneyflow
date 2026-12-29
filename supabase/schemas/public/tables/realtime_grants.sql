CREATE TABLE "public"."realtime_grants" (
  "id"          uuid                     NOT NULL,
  "vault_id"    uuid                     NOT NULL,
  "pubkey_hash" text                     NOT NULL,
  "vault_role"  text                     NOT NULL,
  "purpose"     text                     NOT NULL,
  "expires_at"  timestamp with time zone NOT NULL,
  "revoked_at"  timestamp with time zone,
  "created_at"  timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "delegation_id" uuid,
  CONSTRAINT "realtime_grants_delegation_fkey" FOREIGN KEY (delegation_id) REFERENCES public.session_delegations(id) ON DELETE CASCADE,
  CONSTRAINT "realtime_grants_pkey" PRIMARY KEY (id),
  CONSTRAINT "realtime_grants_pubkey_hash_check" CHECK ((pubkey_hash ~ '^[0-9a-f]{64}$'::text)),
  CONSTRAINT "realtime_grants_purpose_check" CHECK ((purpose = ANY (ARRAY['sync'::text, 'presence'::text]))),
  CONSTRAINT "realtime_grants_vault_role_check" CHECK ((vault_role = ANY (ARRAY['owner'::text, 'member'::text]))),
  CONSTRAINT "realtime_grants_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id)
);

ALTER TABLE "public"."realtime_grants"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."realtime_grants"
  FORCE ROW LEVEL SECURITY;

CREATE INDEX realtime_grants_delegation_idx ON public.realtime_grants (delegation_id) WHERE delegation_id IS NOT NULL;

CREATE INDEX realtime_grants_active_membership_idx ON public.realtime_grants USING btree (vault_id, pubkey_hash, purpose, expires_at)
  WHERE (revoked_at IS NULL);

COMMENT ON TABLE "public"."realtime_grants" IS 'Server-minted short-lived Realtime grants. Browser JWTs contain only the opaque grant id.';

REVOKE ALL ON TABLE "public"."realtime_grants" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."realtime_grants" TO "postgres";

REVOKE ALL ON TABLE "public"."realtime_grants" FROM "service_role", "anon", "authenticated";
