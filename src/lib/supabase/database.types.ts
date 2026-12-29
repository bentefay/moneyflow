export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
    graphql_public: {
        Tables: {
            [_ in never]: never;
        };
        Views: {
            [_ in never]: never;
        };
        Functions: {
            graphql: {
                Args: {
                    extensions?: Json;
                    operationName?: string;
                    query?: string;
                    variables?: Json;
                };
                Returns: Json;
            };
        };
        Enums: {
            [_ in never]: never;
        };
        CompositeTypes: {
            [_ in never]: never;
        };
    };
    public: {
        Tables: {
            passkey_challenges: {
                Row: {
                    ceremony: string;
                    challenge: string;
                    created_at: string;
                    expires_at: string;
                    id: string;
                    pubkey_hash: string | null;
                };
                ComputedFields: never;
                Insert: {
                    ceremony: string;
                    challenge: string;
                    created_at?: string;
                    expires_at: string;
                    id?: string;
                    pubkey_hash?: string | null;
                };
                Update: {
                    ceremony?: string;
                    challenge?: string;
                    created_at?: string;
                    expires_at?: string;
                    id?: string;
                    pubkey_hash?: string | null;
                };
                Relationships: [];
            };
            passkey_credentials: {
                Row: {
                    aaguid: string | null;
                    backed_up: boolean;
                    counter: number;
                    created_at: string;
                    credential_id: string;
                    device_type: string;
                    label: string;
                    last_used_at: string | null;
                    pubkey_hash: string;
                    public_key: string;
                    transports: string[];
                    wrap_version: number;
                    wrapped_secret: string;
                };
                ComputedFields: never;
                Insert: {
                    aaguid?: string | null;
                    backed_up?: boolean;
                    counter?: number;
                    created_at?: string;
                    credential_id: string;
                    device_type?: string;
                    label?: string;
                    last_used_at?: string | null;
                    pubkey_hash: string;
                    public_key: string;
                    transports?: string[];
                    wrap_version?: number;
                    wrapped_secret: string;
                };
                Update: {
                    aaguid?: string | null;
                    backed_up?: boolean;
                    counter?: number;
                    created_at?: string;
                    credential_id?: string;
                    device_type?: string;
                    label?: string;
                    last_used_at?: string | null;
                    pubkey_hash?: string;
                    public_key?: string;
                    transports?: string[];
                    wrap_version?: number;
                    wrapped_secret?: string;
                };
                Relationships: [];
            };
            realtime_grants: {
                Row: {
                    created_at: string;
                    delegation_id: string | null;
                    expires_at: string;
                    id: string;
                    pubkey_hash: string;
                    purpose: string;
                    revoked_at: string | null;
                    vault_id: string;
                    vault_role: string;
                };
                ComputedFields: never;
                Insert: {
                    created_at?: string;
                    delegation_id?: string | null;
                    expires_at: string;
                    id: string;
                    pubkey_hash: string;
                    purpose: string;
                    revoked_at?: string | null;
                    vault_id: string;
                    vault_role: string;
                };
                Update: {
                    created_at?: string;
                    delegation_id?: string | null;
                    expires_at?: string;
                    id?: string;
                    pubkey_hash?: string;
                    purpose?: string;
                    revoked_at?: string | null;
                    vault_id?: string;
                    vault_role?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "realtime_grants_delegation_fkey";
                        columns: ["delegation_id"];
                        isOneToOne: false;
                        referencedRelation: "session_delegations";
                        referencedColumns: ["id"];
                    },
                    {
                        foreignKeyName: "realtime_grants_vault_id_fkey";
                        columns: ["vault_id"];
                        isOneToOne: false;
                        referencedRelation: "vaults";
                        referencedColumns: ["id"];
                    }
                ];
            };
            request_nonces: {
                Row: {
                    expires_at: string;
                    nonce: string;
                    pubkey_hash: string;
                    request_timestamp_ms: number;
                };
                ComputedFields: never;
                Insert: {
                    expires_at: string;
                    nonce: string;
                    pubkey_hash: string;
                    request_timestamp_ms: number;
                };
                Update: {
                    expires_at?: string;
                    nonce?: string;
                    pubkey_hash?: string;
                    request_timestamp_ms?: number;
                };
                Relationships: [];
            };
            session_delegations: {
                Row: {
                    encrypted_vault_key: string;
                    expires_at: string;
                    id: string;
                    pubkey_hash: string;
                    session_pubkey_hash: string;
                    vault_id: string;
                };
                ComputedFields: never;
                Insert: {
                    encrypted_vault_key: string;
                    expires_at?: string;
                    id?: string;
                    pubkey_hash: string;
                    session_pubkey_hash: string;
                    vault_id: string;
                };
                Update: {
                    encrypted_vault_key?: string;
                    expires_at?: string;
                    id?: string;
                    pubkey_hash?: string;
                    session_pubkey_hash?: string;
                    vault_id?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "session_delegations_membership_fkey";
                        columns: ["vault_id", "pubkey_hash"];
                        isOneToOne: false;
                        referencedRelation: "vault_memberships";
                        referencedColumns: ["vault_id", "pubkey_hash"];
                    }
                ];
            };
            user_data: {
                Row: {
                    pubkey_hash: string;
                    updated_at: string | null;
                };
                ComputedFields: never;
                Insert: {
                    pubkey_hash: string;
                    updated_at?: string | null;
                };
                Update: {
                    pubkey_hash?: string;
                    updated_at?: string | null;
                };
                Relationships: [];
            };
            vault_invites: {
                Row: {
                    created_at: string | null;
                    created_by: string;
                    enc_public_key: string | null;
                    encrypted_vault_key: string;
                    expires_at: string;
                    id: string;
                    invite_pubkey: string;
                    redemption_pubkey: string | null;
                    role: string;
                    vault_id: string;
                };
                ComputedFields: never;
                Insert: {
                    created_at?: string | null;
                    created_by: string;
                    enc_public_key?: string | null;
                    encrypted_vault_key: string;
                    expires_at: string;
                    id?: string;
                    invite_pubkey: string;
                    redemption_pubkey?: string | null;
                    role: string;
                    vault_id: string;
                };
                Update: {
                    created_at?: string | null;
                    created_by?: string;
                    enc_public_key?: string | null;
                    encrypted_vault_key?: string;
                    expires_at?: string;
                    id?: string;
                    invite_pubkey?: string;
                    redemption_pubkey?: string | null;
                    role?: string;
                    vault_id?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_invites_vault_id_fkey";
                        columns: ["vault_id"];
                        isOneToOne: false;
                        referencedRelation: "vaults";
                        referencedColumns: ["id"];
                    }
                ];
            };
            vault_memberships: {
                Row: {
                    created_at: string | null;
                    enc_public_key: string | null;
                    encrypted_vault_key: string;
                    id: string;
                    pubkey_hash: string;
                    role: string;
                    vault_id: string;
                };
                ComputedFields: never;
                Insert: {
                    created_at?: string | null;
                    enc_public_key?: string | null;
                    encrypted_vault_key: string;
                    id?: string;
                    pubkey_hash: string;
                    role: string;
                    vault_id: string;
                };
                Update: {
                    created_at?: string | null;
                    enc_public_key?: string | null;
                    encrypted_vault_key?: string;
                    id?: string;
                    pubkey_hash?: string;
                    role?: string;
                    vault_id?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_memberships_vault_id_fkey";
                        columns: ["vault_id"];
                        isOneToOne: false;
                        referencedRelation: "vaults";
                        referencedColumns: ["id"];
                    }
                ];
            };
            vault_op_ranges: {
                Row: {
                    end_counter: number;
                    op_id: string;
                    peer_id: string;
                    start_counter: number;
                    vault_id: string;
                };
                ComputedFields: never;
                Insert: {
                    end_counter: number;
                    op_id: string;
                    peer_id: string;
                    start_counter: number;
                    vault_id: string;
                };
                Update: {
                    end_counter?: number;
                    op_id?: string;
                    peer_id?: string;
                    start_counter?: number;
                    vault_id?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_op_ranges_op_id_fkey";
                        columns: ["op_id"];
                        isOneToOne: false;
                        referencedRelation: "vault_ops";
                        referencedColumns: ["id"];
                    },
                    {
                        foreignKeyName: "vault_op_ranges_op_id_fkey";
                        columns: ["op_id"];
                        isOneToOne: false;
                        referencedRelation: "vault_updates";
                        referencedColumns: ["id"];
                    },
                    {
                        foreignKeyName: "vault_op_ranges_vault_id_peer_id_fkey";
                        columns: ["vault_id", "peer_id"];
                        isOneToOne: false;
                        referencedRelation: "vault_peers";
                        referencedColumns: ["vault_id", "peer_id"];
                    }
                ];
            };
            vault_ops: {
                Row: {
                    author_pubkey_hash: string;
                    created_at: string | null;
                    encrypted_data: string;
                    id: string;
                    legacy_base_snapshot_version: number | null;
                    legacy_hlc_timestamp: string | null;
                    legacy_update_id: string | null;
                    vault_id: string;
                    version_vector: string;
                };
                ComputedFields: never;
                Insert: {
                    author_pubkey_hash: string;
                    created_at?: string | null;
                    encrypted_data: string;
                    id?: string;
                    legacy_base_snapshot_version?: number | null;
                    legacy_hlc_timestamp?: string | null;
                    legacy_update_id?: string | null;
                    vault_id: string;
                    version_vector: string;
                };
                Update: {
                    author_pubkey_hash?: string;
                    created_at?: string | null;
                    encrypted_data?: string;
                    id?: string;
                    legacy_base_snapshot_version?: number | null;
                    legacy_hlc_timestamp?: string | null;
                    legacy_update_id?: string | null;
                    vault_id?: string;
                    version_vector?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_ops_vault_id_fkey";
                        columns: ["vault_id"];
                        isOneToOne: false;
                        referencedRelation: "vaults";
                        referencedColumns: ["id"];
                    }
                ];
            };
            vault_peers: {
                Row: {
                    peer_id: string;
                    vault_id: string;
                };
                ComputedFields: never;
                Insert: {
                    peer_id: string;
                    vault_id: string;
                };
                Update: {
                    peer_id?: string;
                    vault_id?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_peers_vault_id_fkey";
                        columns: ["vault_id"];
                        isOneToOne: false;
                        referencedRelation: "vaults";
                        referencedColumns: ["id"];
                    }
                ];
            };
            vault_snapshot_versions: {
                Row: {
                    counter: number;
                    peer_id: string;
                    snapshot_id: string;
                    vault_id: string;
                };
                ComputedFields: never;
                Insert: {
                    counter: number;
                    peer_id: string;
                    snapshot_id: string;
                    vault_id: string;
                };
                Update: {
                    counter?: number;
                    peer_id?: string;
                    snapshot_id?: string;
                    vault_id?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_snapshot_versions_vault_id_peer_id_fkey";
                        columns: ["vault_id", "peer_id"];
                        isOneToOne: false;
                        referencedRelation: "vault_peers";
                        referencedColumns: ["vault_id", "peer_id"];
                    },
                    {
                        foreignKeyName: "vault_snapshot_versions_vault_id_snapshot_id_fkey";
                        columns: ["vault_id", "snapshot_id"];
                        isOneToOne: false;
                        referencedRelation: "vault_snapshots";
                        referencedColumns: ["vault_id", "id"];
                    }
                ];
            };
            vault_snapshots: {
                Row: {
                    created_at: string | null;
                    encrypted_data: string;
                    hlc_timestamp: string;
                    id: string;
                    revision: number;
                    updated_at: string | null;
                    vault_id: string;
                    version: number;
                    version_vector: string;
                };
                ComputedFields: never;
                Insert: {
                    created_at?: string | null;
                    encrypted_data: string;
                    hlc_timestamp: string;
                    id?: string;
                    revision: number;
                    updated_at?: string | null;
                    vault_id: string;
                    version: number;
                    version_vector: string;
                };
                Update: {
                    created_at?: string | null;
                    encrypted_data?: string;
                    hlc_timestamp?: string;
                    id?: string;
                    revision?: number;
                    updated_at?: string | null;
                    vault_id?: string;
                    version?: number;
                    version_vector?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_snapshots_vault_id_fkey";
                        columns: ["vault_id"];
                        isOneToOne: false;
                        referencedRelation: "vaults";
                        referencedColumns: ["id"];
                    }
                ];
            };
            vault_updates_legacy: {
                Row: {
                    author_pubkey_hash: string;
                    base_snapshot_version: number;
                    created_at: string | null;
                    encrypted_data: string;
                    hlc_timestamp: string;
                    id: string;
                    vault_id: string;
                };
                ComputedFields: never;
                Insert: {
                    author_pubkey_hash: string;
                    base_snapshot_version: number;
                    created_at?: string | null;
                    encrypted_data: string;
                    hlc_timestamp: string;
                    id?: string;
                    vault_id: string;
                };
                Update: {
                    author_pubkey_hash?: string;
                    base_snapshot_version?: number;
                    created_at?: string | null;
                    encrypted_data?: string;
                    hlc_timestamp?: string;
                    id?: string;
                    vault_id?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_updates_legacy_vault_id_fkey";
                        columns: ["vault_id"];
                        isOneToOne: false;
                        referencedRelation: "vaults";
                        referencedColumns: ["id"];
                    }
                ];
            };
            vaults: {
                Row: {
                    created_at: string | null;
                    deleted_at: string | null;
                    genesis_op_id: string | null;
                    id: string;
                    key_history: NonNullable<Json>;
                    key_version: number;
                };
                ComputedFields: never;
                Insert: {
                    created_at?: string | null;
                    deleted_at?: string | null;
                    genesis_op_id?: string | null;
                    id?: string;
                    key_history?: NonNullable<Json>;
                    key_version?: number;
                };
                Update: {
                    created_at?: string | null;
                    deleted_at?: string | null;
                    genesis_op_id?: string | null;
                    id?: string;
                    key_history?: NonNullable<Json>;
                    key_version?: number;
                };
                Relationships: [];
            };
        };
        Views: {
            vault_updates: {
                Row: {
                    author_pubkey_hash: string;
                    base_snapshot_version: number;
                    created_at: string | null;
                    encrypted_data: string;
                    hlc_timestamp: string;
                    id: string;
                    vault_id: string;
                };
                ComputedFields: never;
                Insert: {
                    author_pubkey_hash?: string | null;
                    base_snapshot_version?: number | null;
                    created_at?: string | null;
                    encrypted_data?: string | null;
                    hlc_timestamp?: string | null;
                    id?: string | null;
                    vault_id?: string | null;
                };
                Update: {
                    author_pubkey_hash?: string | null;
                    base_snapshot_version?: number | null;
                    created_at?: string | null;
                    encrypted_data?: string | null;
                    hlc_timestamp?: string | null;
                    id?: string | null;
                    vault_id?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "vault_ops_vault_id_fkey";
                        columns: ["vault_id"];
                        isOneToOne: false;
                        referencedRelation: "vaults";
                        referencedColumns: ["id"];
                    }
                ];
            };
        };
        Functions: {
            accept_vault_invite: {
                Args: {
                    p_enc_public_key: string;
                    p_encrypted_vault_key: string;
                    p_invite_id: string;
                    p_invite_pubkey: string;
                    p_pubkey_hash: string;
                    p_redemption_pubkey: string;
                    p_role: string;
                    p_vault_id: string;
                };
                Returns: {
                    role: string;
                    vault_id: string;
                }[];
            };
            append_vault_ops: {
                Args: {
                    p_author_pubkey_hash: string;
                    p_delegation_id?: string;
                    p_key_version?: number;
                    p_ops: Json;
                    p_vault_id: string;
                };
                Returns: string[];
            };
            claim_passkey_challenge: {
                Args: { p_ceremony: string; p_challenge_id: string };
                Returns: {
                    challenge: string;
                    pubkey_hash: string;
                }[];
            };
            claim_request_nonce: {
                Args: { p_nonce: string; p_pubkey_hash: string; p_request_timestamp_ms: number };
                Returns: boolean;
            };
            cleanup_expired_invites: { Args: Record<PropertyKey, never>; Returns: undefined };
            create_passkey_challenge: {
                Args: {
                    p_ceremony: string;
                    p_challenge: string;
                    p_pubkey_hash?: string;
                    p_ttl_seconds: number;
                };
                Returns: {
                    challenge: string;
                    challenge_id: string;
                }[];
            };
            create_session_delegation: {
                Args: {
                    p_duration_hours?: number;
                    p_encrypted_vault_key: string;
                    p_expires_by?: string;
                    p_key_version?: number;
                    p_pubkey_hash: string;
                    p_session_pubkey_hash: string;
                    p_vault_id: string;
                };
                Returns: {
                    delegation_id: string;
                    expires_at: string;
                }[];
            };
            create_vault_for_owner: {
                Args: {
                    p_enc_public_key: string;
                    p_encrypted_vault_key: string;
                    p_owner_pubkey_hash: string;
                };
                Returns: string;
            };
            create_vault_invite: {
                Args: {
                    p_confirm_owner: boolean;
                    p_encrypted_vault_key: string;
                    p_expiry_hours: number;
                    p_invite_pubkey: string;
                    p_key_version: number;
                    p_owner_pubkey_hash: string;
                    p_redemption_pubkey: string;
                    p_role: string;
                    p_vault_id: string;
                };
                Returns: {
                    expires_at: string;
                    id: string;
                }[];
            };
            create_vault_with_genesis: {
                Args: {
                    p_enc_public_key: string;
                    p_encrypted_data: string;
                    p_encrypted_vault_key: string;
                    p_operation_id: string;
                    p_owner_pubkey_hash: string;
                    p_ranges: Json;
                    p_version_vector: string;
                };
                Returns: string;
            };
            current_realtime_claims: { Args: Record<PropertyKey, never>; Returns: Json };
            current_realtime_vault_id: { Args: Record<PropertyKey, never>; Returns: string };
            leave_vault: { Args: { p_pubkey_hash: string; p_vault_id: string }; Returns: boolean };
            lock_vault_write: {
                Args: {
                    p_delegation_id: string;
                    p_key_version: number;
                    p_pubkey_hash: string;
                    p_vault_id: string;
                };
                Returns: boolean;
            };
            lookup_vault_invite: {
                Args: { p_invite_pubkey: string };
                Returns: {
                    encrypted_vault_key: string;
                    expires_at: string;
                    id: string;
                    role: string;
                    sender_key: string;
                    vault_id: string;
                }[];
            };
            read_missing_ops: {
                Args: {
                    p_after_created_at?: string;
                    p_after_id?: string;
                    p_clock: Json;
                    p_delegation_id?: string;
                    p_limit: number;
                    p_pubkey_hash: string;
                    p_vault_id: string;
                };
                Returns: {
                    author_pubkey_hash: string;
                    created_at: string;
                    encrypted_data: string;
                    has_genesis: boolean;
                    has_more: boolean;
                    id: string;
                    total_count: number;
                    version_vector: string;
                }[];
            };
            read_passkey_credentials: {
                Args: { p_pubkey_hash: string };
                Returns: {
                    backed_up: boolean;
                    created_at: string;
                    credential_id: string;
                    label: string;
                    last_used_at: string;
                    transports: string[];
                }[];
            };
            read_passkey_for_authentication: {
                Args: { p_credential_id: string };
                Returns: {
                    counter: number;
                    credential_id: string;
                    pubkey_hash: string;
                    public_key: string;
                    transports: string[];
                    wrap_version: number;
                    wrapped_secret: string;
                }[];
            };
            read_sync_snapshot: {
                Args: {
                    p_delegation_id?: string;
                    p_include_data?: boolean;
                    p_index?: number;
                    p_max_clock?: Json;
                    p_pubkey_hash: string;
                    p_vault_id: string;
                };
                Returns: {
                    created_at: string;
                    encrypted_data: string;
                    hlc_timestamp: string;
                    id: string;
                    updated_at: string;
                    version: number;
                    version_vector: string;
                }[];
            };
            read_sync_totals: {
                Args: { p_delegation_id?: string; p_pubkey_hash: string; p_vault_id: string };
                Returns: {
                    byte_count: number;
                    op_count: number;
                }[];
            };
            read_user_identity: {
                Args: { p_pubkey_hash: string };
                Returns: {
                    updated_at: string;
                }[];
            };
            read_vault_invites: {
                Args: { p_pubkey_hash: string; p_vault_id: string };
                Returns: {
                    created_at: string;
                    expires_at: string;
                    id: string;
                    role: string;
                }[];
            };
            read_vault_members: {
                Args: { p_delegation_id?: string; p_pubkey_hash: string; p_vault_id: string };
                Returns: {
                    created_at: string;
                    enc_public_key: string;
                    pubkey_hash: string;
                    role: string;
                }[];
            };
            read_vault_memberships: {
                Args: { p_delegation_id?: string; p_pubkey_hash: string; p_vault_id?: string };
                Returns: {
                    created_at: string;
                    encrypted_vault_key: string;
                    genesis_op_id: string;
                    key_history: Json;
                    key_version: number;
                    role: string;
                    vault_created_at: string;
                    vault_id: string;
                }[];
            };
            realtime_grant_allows: {
                Args: { p_purpose: string; p_vault_id: string };
                Returns: boolean;
            };
            realtime_topic_allowed: {
                Args: { p_extension: string; p_topic: string };
                Returns: boolean;
            };
            realtime_topic_send_allowed: {
                Args: { p_extension: string; p_topic: string };
                Returns: boolean;
            };
            record_passkey_authentication: {
                Args: { p_counter: number; p_credential_id: string };
                Returns: boolean;
            };
            register_passkey_credential: {
                Args: {
                    p_aaguid: string;
                    p_backed_up: boolean;
                    p_counter: number;
                    p_credential_id: string;
                    p_device_type: string;
                    p_label: string;
                    p_pubkey_hash: string;
                    p_public_key: string;
                    p_transports: string[];
                    p_wrap_version: number;
                    p_wrapped_secret: string;
                };
                Returns: boolean;
            };
            register_user_identity: {
                Args: { p_pubkey_hash: string };
                Returns: {
                    is_new: boolean;
                    updated_at: string;
                }[];
            };
            rekey_vault_members: {
                Args: { p_member_keys: Json; p_owner_pubkey_hash: string; p_vault_id: string };
                Returns: boolean;
            };
            remove_vault_member: {
                Args: {
                    p_encrypted_previous_vault_key: string;
                    p_expected_key_version: number;
                    p_member_keys: Json;
                    p_owner_pubkey_hash: string;
                    p_target_pubkey_hash: string;
                    p_vault_id: string;
                };
                Returns: number;
            };
            resolve_session_delegation: {
                Args: { p_delegation_id: string; p_session_pubkey_hash: string };
                Returns: {
                    encrypted_vault_key: string;
                    pubkey_hash: string;
                    vault_id: string;
                }[];
            };
            revoke_delegated_realtime_grant: {
                Args: {
                    p_delegation_id: string;
                    p_grant_id: string;
                    p_pubkey_hash: string;
                    p_purpose: string;
                    p_vault_id: string;
                };
                Returns: boolean;
            };
            revoke_passkey_credential: {
                Args: { p_credential_id: string; p_pubkey_hash: string };
                Returns: boolean;
            };
            revoke_realtime_grant: {
                Args: {
                    p_grant_id: string;
                    p_pubkey_hash: string;
                    p_purpose: string;
                    p_vault_id: string;
                };
                Returns: boolean;
            };
            revoke_session_delegation: {
                Args: { p_delegation_id: string; p_pubkey_hash: string };
                Returns: boolean;
            };
            revoke_vault_invite: {
                Args: { p_invite_id: string; p_owner_pubkey_hash: string };
                Returns: boolean;
            };
            rotate_delegated_realtime_grant: {
                Args: {
                    p_delegation_id: string;
                    p_previous_grant_id: string;
                    p_pubkey_hash: string;
                    p_purpose: string;
                    p_ttl_seconds: number;
                    p_vault_id: string;
                };
                Returns: {
                    expires_at: string;
                    grant_id: string;
                    vault_role: string;
                }[];
            };
            rotate_realtime_grant: {
                Args: {
                    p_previous_grant_id: string;
                    p_pubkey_hash: string;
                    p_purpose: string;
                    p_ttl_seconds: number;
                    p_vault_id: string;
                };
                Returns: {
                    expires_at: string;
                    grant_id: string;
                    vault_role: string;
                }[];
            };
            save_vault_snapshot: {
                Args: {
                    p_clock: Json;
                    p_delegation_id?: string;
                    p_encrypted_data: string;
                    p_hlc_timestamp: string;
                    p_key_version?: number;
                    p_pubkey_hash: string;
                    p_vault_id: string;
                    p_version: number;
                    p_version_vector: string;
                };
                Returns: string;
            };
            soft_delete_vault: {
                Args: { p_owner_pubkey_hash: string; p_vault_id: string };
                Returns: boolean;
            };
            store_vault_ops: {
                Args: { p_author: string; p_ops: Json; p_vault_id: string };
                Returns: string[];
            };
            valid_loro_clock: { Args: { p_clock: Json }; Returns: boolean };
        };
        Enums: {
            [_ in never]: never;
        };
        CompositeTypes: {
            [_ in never]: never;
        };
    };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
    DefaultSchemaTableNameOrOptions extends
        | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
        | { schema: keyof DatabaseWithoutInternals },
    TableName extends (DefaultSchemaTableNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals;
    }
        ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
              DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
        : never) = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
    ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
          DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
          Row: infer R;
      }
        ? R
        : never
    : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
            DefaultSchema["Views"])
      ? (DefaultSchema["Tables"] &
            DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
            Row: infer R;
        }
          ? R
          : never
      : never;

export type TablesInsert<
    DefaultSchemaTableNameOrOptions extends
        | keyof DefaultSchema["Tables"]
        | { schema: keyof DatabaseWithoutInternals },
    TableName extends (DefaultSchemaTableNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals;
    }
        ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
        : never) = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
    ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
          Insert: infer I;
      }
        ? I
        : never
    : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
      ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
            Insert: infer I;
        }
          ? I
          : never
      : never;

export type TablesUpdate<
    DefaultSchemaTableNameOrOptions extends
        | keyof DefaultSchema["Tables"]
        | { schema: keyof DatabaseWithoutInternals },
    TableName extends (DefaultSchemaTableNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals;
    }
        ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
        : never) = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
    ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
          Update: infer U;
      }
        ? U
        : never
    : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
      ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
            Update: infer U;
        }
          ? U
          : never
      : never;

export type Enums<
    DefaultSchemaEnumNameOrOptions extends
        | keyof DefaultSchema["Enums"]
        | { schema: keyof DatabaseWithoutInternals },
    EnumName extends (DefaultSchemaEnumNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals;
    }
        ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
        : never) = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
    ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
    : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
      ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
      : never;

export type CompositeTypes<
    PublicCompositeTypeNameOrOptions extends
        | keyof DefaultSchema["CompositeTypes"]
        | { schema: keyof DatabaseWithoutInternals },
    CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
        schema: keyof DatabaseWithoutInternals;
    }
        ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
        : never) = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
    ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
    : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
      ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
      : never;

export const Constants = {
    graphql_public: {
        Enums: {}
    },
    public: {
        Enums: {}
    }
} as const;
