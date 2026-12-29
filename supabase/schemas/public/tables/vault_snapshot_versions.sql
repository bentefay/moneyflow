CREATE TABLE public.vault_snapshot_versions (
    vault_id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    peer_id text NOT NULL,
    counter integer NOT NULL CHECK (counter >= 0),
    PRIMARY KEY (vault_id, snapshot_id, peer_id),
    FOREIGN KEY (vault_id, snapshot_id) REFERENCES public.vault_snapshots(vault_id, id) ON DELETE CASCADE,
    FOREIGN KEY (vault_id, peer_id) REFERENCES public.vault_peers(vault_id, peer_id) ON DELETE CASCADE
);
ALTER TABLE public.vault_snapshot_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_snapshot_versions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vault_snapshot_versions FROM PUBLIC, anon, authenticated, service_role;
