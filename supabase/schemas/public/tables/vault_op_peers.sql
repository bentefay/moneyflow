-- One directory entry per peer, so clocks need not enumerate the entire operation log.
CREATE TABLE public.vault_op_peers (
    vault_id uuid NOT NULL REFERENCES public.vaults(id) ON DELETE RESTRICT,
    peer_id text NOT NULL CHECK (peer_id ~ '^(0|[1-9][0-9]{0,19})$'
        AND (length(peer_id) < 20 OR peer_id COLLATE "C" <= '18446744073709551615')),
    PRIMARY KEY (vault_id, peer_id)
);
ALTER TABLE public.vault_op_peers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_op_peers FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vault_op_peers FROM PUBLIC, anon, authenticated, service_role;
