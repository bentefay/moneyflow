CREATE TABLE public.session_delegations (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    vault_id uuid NOT NULL,
    pubkey_hash text NOT NULL,
    session_pubkey_hash text NOT NULL,
    encrypted_vault_key text NOT NULL,
    expires_at timestamp with time zone NOT NULL DEFAULT (clock_timestamp() + interval '12 hours'),
    CONSTRAINT session_delegations_pkey PRIMARY KEY (id),
    CONSTRAINT session_delegations_key_check CHECK (session_pubkey_hash ~ '^[0-9a-f]{64}$' AND session_pubkey_hash <> pubkey_hash),
    CONSTRAINT session_delegations_wrapper_check CHECK (length(encrypted_vault_key) BETWEEN 1 AND 4096),
    CONSTRAINT session_delegations_membership_fkey FOREIGN KEY (vault_id, pubkey_hash)
        REFERENCES public.vault_memberships(vault_id, pubkey_hash) ON DELETE CASCADE
);

ALTER TABLE public.session_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_delegations FORCE ROW LEVEL SECURITY;
CREATE INDEX session_delegations_membership_idx ON public.session_delegations (vault_id, pubkey_hash, expires_at);
REVOKE ALL ON TABLE public.session_delegations FROM PUBLIC, anon, authenticated, service_role;
