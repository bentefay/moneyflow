CREATE TABLE public.vault_op_ranges (
    vault_id uuid NOT NULL,
    op_id uuid NOT NULL REFERENCES public.vault_ops(id) ON DELETE RESTRICT,
    peer_id text NOT NULL,
    start_counter integer NOT NULL CHECK (start_counter >= 0),
    end_counter integer NOT NULL CHECK (end_counter > start_counter),
    PRIMARY KEY (op_id, peer_id),
    FOREIGN KEY (vault_id, peer_id) REFERENCES public.vault_op_peers(vault_id, peer_id) ON DELETE RESTRICT
);
ALTER TABLE public.vault_op_ranges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_op_ranges FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vault_op_ranges FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX vault_op_ranges_missing_idx ON public.vault_op_ranges (vault_id, peer_id, end_counter, op_id);

CREATE TRIGGER vault_op_ranges_append_only
    BEFORE DELETE OR UPDATE OR TRUNCATE ON public.vault_op_ranges
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_vault_op_mutation();
