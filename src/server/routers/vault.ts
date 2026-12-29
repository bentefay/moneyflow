/**
 * Vault Router
 *
 * Handles vault CRUD operations and membership management.
 *
 * Zero-Knowledge Design:
 * - Vault metadata includes an encrypted key history for replaying older operations.
 * - Ownership is tracked via 'owner' role in vault_memberships
 * - Vault names and other metadata are stored encrypted in CRDT snapshots/updates
 */

import { TRPCError } from "@trpc/server";

import { createSupabaseClient } from "@/lib/supabase/server";

import {
    membershipVaultSchema,
    keyHistorySchema,
    vaultCreateInput,
    vaultDeleteInput,
    vaultGetInput,
    vaultLeaveInput,
    vaultMembersInput,
    vaultRoleSchema
} from "../schemas/vault";
import { protectedProcedure, router } from "../trpc";

export const vaultRouter = router({
    /**
     * List all vaults the user is a member of.
     *
     * Returns vault IDs and encrypted vault keys for decryption.
     */
    list: protectedProcedure.query(async ({ ctx }) => {
        const supabase = await createSupabaseClient();

        // Get all vault memberships for this user
        const { data: memberships, error: memberError } = await supabase
            .rpc("read_vault_memberships", {
                p_pubkey_hash: ctx.pubkeyHash,
                p_delegation_id: ctx.delegation?.id
            })
            .select(
                "vault_id, role, encrypted_vault_key, created_at, vault_created_at, key_version"
            );
        if (memberError) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to list vaults"
            });
        }

        // Transform to output format, narrowing the persisted role at the DB boundary rather
        // than casting. A membership with an unrecognized role or missing vault is dropped.
        const vaults = (memberships ?? []).flatMap((m) => {
            const vault = membershipVaultSchema.safeParse({
                id: m.vault_id,
                created_at: m.vault_created_at,
                key_version: m.key_version
            });
            const role = vaultRoleSchema.safeParse(m.role);
            if (!vault.success || !role.success || !vault.data) return [];

            return [
                {
                    id: vault.data.id,
                    keyVersion: vault.data.key_version,
                    role: role.data,
                    encryptedVaultKey: ctx.delegation?.encrypted_vault_key ?? m.encrypted_vault_key,
                    createdAt: vault.data.created_at ?? m.created_at
                }
            ];
        });

        return { vaults };
    }),

    /**
     * Create a new vault.
     *
     * The creator automatically becomes the owner with the vault key.
     */
    create: protectedProcedure.input(vaultCreateInput).mutation(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        const { data: vaultId, error: vaultError } = await supabase.rpc(
            "create_vault_with_genesis",
            {
                p_owner_pubkey_hash: ctx.pubkeyHash,
                p_encrypted_vault_key: input.encryptedVaultKey,
                p_enc_public_key: input.encPublicKey,
                p_operation_id: input.genesis.id,
                p_encrypted_data: input.genesis.encryptedData,
                p_version_vector: input.genesis.versionVector,
                p_ranges: input.genesis.ranges
            }
        );

        if (vaultError || !vaultId) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to create vault"
            });
        }

        return { vaultId };
    }),

    /**
     * Get vault details.
     *
     * Only accessible to vault members.
     * Returns the encrypted vault key for this user (to decrypt CRDT data).
     */
    get: protectedProcedure.input(vaultGetInput).query(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        // Check membership and get vault
        const { data: membership, error: memberError } = await supabase
            .rpc("read_vault_memberships", {
                p_pubkey_hash: ctx.pubkeyHash,
                p_vault_id: input.vaultId,
                p_delegation_id: ctx.delegation?.id
            })
            .single();

        if (memberError || !membership) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or access denied"
            });
        }

        const history = keyHistorySchema.safeParse(membership.key_history);
        if (!history.success) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to load vault keys"
            });
        }
        return {
            vault: { id: membership.vault_id, created_at: membership.vault_created_at },
            keyVersion: membership.key_version,
            keyHistory: history.data,
            role: membership.role,
            encryptedVaultKey: ctx.delegation?.encrypted_vault_key ?? membership.encrypted_vault_key
        };
    }),

    /**
     * Get all members of a vault.
     *
     * Only accessible to vault members.
     */
    members: protectedProcedure.input(vaultMembersInput).query(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        // Verify caller is a member
        const { data: callerMembership, error: callerError } = await supabase
            .rpc("read_vault_memberships", {
                p_pubkey_hash: ctx.pubkeyHash,
                p_vault_id: input.vaultId,
                p_delegation_id: ctx.delegation?.id
            })
            .select("role")
            .single();

        if (callerError || !callerMembership) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or access denied"
            });
        }

        // Get all members
        const { data: members, error: membersError } = await supabase
            .rpc("read_vault_members", {
                p_pubkey_hash: ctx.pubkeyHash,
                p_vault_id: input.vaultId,
                p_delegation_id: ctx.delegation?.id
            })
            .select("pubkey_hash, role, created_at");

        if (membersError) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to list vault members"
            });
        }

        return members;
    }),

    /**
     * Delete a vault.
     *
     * Only accessible to vault owner. Cascades to memberships, snapshots, updates.
     */
    delete: protectedProcedure.input(vaultDeleteInput).mutation(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        // Verify ownership via membership role
        const { data: membership, error: memberError } = await supabase
            .rpc("read_vault_memberships", {
                p_pubkey_hash: ctx.pubkeyHash,
                p_vault_id: input.vaultId,
                p_delegation_id: ctx.delegation?.id
            })
            .select("role")
            .single();

        if (memberError || !membership) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or access denied"
            });
        }

        if (membership.role !== "owner") {
            throw new TRPCError({
                code: "FORBIDDEN",
                message: "Only the owner can delete the vault"
            });
        }

        const { data: deleted, error: deleteError } = await supabase.rpc("soft_delete_vault", {
            p_vault_id: input.vaultId,
            p_owner_pubkey_hash: ctx.pubkeyHash
        });

        if (deleteError || deleted !== true) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or access denied"
            });
        }

        return { success: true };
    }),

    /**
     * Leave a vault.
     *
     * Members can leave, but owners must transfer ownership first.
     */
    leave: protectedProcedure.input(vaultLeaveInput).mutation(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        // Check user's role
        const { data: membership, error: memberError } = await supabase
            .rpc("read_vault_memberships", {
                p_pubkey_hash: ctx.pubkeyHash,
                p_vault_id: input.vaultId,
                p_delegation_id: ctx.delegation?.id
            })
            .select("role")
            .single();

        if (memberError || !membership) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or you are not a member"
            });
        }

        if (membership.role === "owner") {
            throw new TRPCError({
                code: "FORBIDDEN",
                message: "Owner cannot leave vault. Transfer ownership or delete the vault."
            });
        }

        // The procedure locks the vault and checks the member role again before deletion.
        const { data: left, error: deleteError } = await supabase.rpc("leave_vault", {
            p_vault_id: input.vaultId,
            p_pubkey_hash: ctx.pubkeyHash
        });

        if (deleteError) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to leave vault"
            });
        }
        if (!left) {
            throw new TRPCError({
                code: "FORBIDDEN",
                message: "Membership changed before leaving the vault"
            });
        }

        return { success: true };
    })
});
