SET local check_function_bodies = off;

CREATE TABLE "public"."vault_snapshot_history" (
  "id"             bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "vault_id"       uuid   NOT NULL,
  "encrypted_data" text   NOT NULL,
  "version_vector" text   NOT NULL,
  CONSTRAINT "vault_snapshot_history_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."vault_snapshot_history"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_snapshot_history"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_snapshot_history" FROM "anon", "authenticated";

REVOKE ALL ON SEQUENCE "public"."vault_snapshot_history_id_seq" FROM "service_role";

REVOKE ALL ON SEQUENCE "public"."vault_snapshot_history_id_seq" FROM "anon";

REVOKE ALL ON SEQUENCE "public"."vault_snapshot_history_id_seq" FROM "authenticated";

CREATE OR REPLACE FUNCTION public.archive_vault_snapshot()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    -- The current snapshot row serializes replacements. If a client restores a prior
    -- ciphertext, remove that copy before archiving its predecessor.
    DELETE FROM public.vault_snapshot_history h
        WHERE h.vault_id = OLD.vault_id AND h.encrypted_data = NEW.encrypted_data;

    INSERT INTO public.vault_snapshot_history (vault_id, encrypted_data, version_vector)
        VALUES (OLD.vault_id, OLD.encrypted_data, OLD.version_vector);

    DELETE FROM public.vault_snapshot_history h WHERE h.id IN (
        SELECT id FROM public.vault_snapshot_history
        WHERE vault_id = OLD.vault_id ORDER BY id DESC OFFSET 3
    );
    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."archive_vault_snapshot"() FROM PUBLIC, "service_role", "anon", "authenticated";

ALTER TABLE "public"."vault_snapshot_history"
  ADD CONSTRAINT "vault_snapshot_history_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

CREATE INDEX vault_snapshot_history_recent_idx ON public.vault_snapshot_history USING btree (vault_id, id DESC);

CREATE TRIGGER archive_vault_snapshot
  AFTER UPDATE ON public.vault_snapshots
  FOR EACH ROW
  WHEN ((old.encrypted_data IS DISTINCT FROM new.encrypted_data))
  EXECUTE FUNCTION public.archive_vault_snapshot();

REVOKE ALL ON FUNCTION "public"."archive_vault_snapshot"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."archive_vault_snapshot"() TO "postgres";

REVOKE ALL ON SEQUENCE "public"."vault_snapshot_history_id_seq" FROM "postgres";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."vault_snapshot_history_id_seq" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_snapshot_history" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."vault_snapshot_history" TO "postgres";

REVOKE ALL ON TABLE "public"."vault_snapshot_history" FROM "service_role";

GRANT SELECT ON TABLE "public"."vault_snapshot_history" TO "service_role";
