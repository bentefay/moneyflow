CREATE TABLE "public"."vaults" (
  "id"         uuid                     NOT NULL DEFAULT extensions.uuid_generate_v4(),
  "created_at" timestamp with time zone DEFAULT now(),
  "deleted_at" timestamp with time zone,
  "key_version" integer NOT NULL DEFAULT 1,
  "key_history" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "genesis_op_id" uuid,
  CONSTRAINT "vaults_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."vaults"
  ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Direct API access denied" ON "public"."vaults"
  AS RESTRICTIVE
  FOR ALL
  TO "anon", "authenticated"
  USING (false)
  WITH CHECK (false);

COMMENT ON TABLE "public"."vaults" IS 'Vault metadata only. All financial data is in encrypted snapshots/updates.';

REVOKE ALL ON TABLE "public"."vaults" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vaults" TO "postgres";

REVOKE ALL ON TABLE "public"."vaults" FROM "service_role";

GRANT INSERT, SELECT, UPDATE ON TABLE "public"."vaults" TO "service_role";

REVOKE ALL ON TABLE "public"."vaults" FROM "anon", "authenticated";

-- Avoid a reverse FK to append-only vault_ops. The atomic creation RPC sets this marker.
COMMENT ON COLUMN public.vaults.genesis_op_id IS 'Immutable first operation recorded at creation. NULL for vaults whose complete operation history is unknown.';
