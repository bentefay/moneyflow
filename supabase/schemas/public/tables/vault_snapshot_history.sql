CREATE TABLE public.vault_snapshot_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    vault_id uuid NOT NULL REFERENCES public.vaults(id) ON DELETE CASCADE,
    encrypted_data text NOT NULL,
    version_vector text NOT NULL
);

CREATE INDEX vault_snapshot_history_recent_idx ON public.vault_snapshot_history(vault_id, id DESC);

ALTER TABLE public.vault_snapshot_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_snapshot_history FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.vault_snapshot_history FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.vault_snapshot_history_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.vault_snapshot_history TO service_role;
