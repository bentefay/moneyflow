/** Member removal and client-generated replacement wrappers commit together. */
import { TRPCError } from "@trpc/server";

import { createSupabaseClient } from "@/lib/supabase/server";

import { membershipListInput, membershipRemoveInput } from "../schemas/membership";
import { vaultRoleSchema } from "../schemas/vault";
import { protectedProcedure, router } from "../trpc";

export const membershipRouter = router({
    /**
     * List all members of a vault.
     *
     * Accessible to all vault members.
     * Returns enc_public_key for each member (needed for re-keying).
     */
    list: protectedProcedure.input(membershipListInput).query(async ({ ctx, input }) => {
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

        // Get all members with enc_public_key for re-keying
        const { data: members, error: membersError } = await supabase
            .rpc("read_vault_members", {
                p_pubkey_hash: ctx.pubkeyHash,
                p_vault_id: input.vaultId,
                p_delegation_id: ctx.delegation?.id
            })
            .select("pubkey_hash, role, enc_public_key, created_at");

        if (membersError) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to list vault members"
            });
        }

        // Narrow the persisted role at the DB boundary rather than casting.
        return {
            members: (members ?? []).flatMap((m) => {
                const role = vaultRoleSchema.safeParse(m.role);
                return role.success
                    ? [
                          {
                              pubkeyHash: m.pubkey_hash,
                              role: role.data,
                              encPublicKey: m.enc_public_key,
                              createdAt: m.created_at
                          }
                      ]
                    : [];
            })
        };
    }),

    /** Remove a member and rotate the vault key in one transaction. */
    remove: protectedProcedure.input(membershipRemoveInput).mutation(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        // Verify caller is owner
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

        if (callerMembership.role !== "owner") {
            throw new TRPCError({
                code: "FORBIDDEN",
                message: "Only the owner can remove members"
            });
        }

        // Cannot remove yourself (use vault.leave or vault.delete instead)
        if (input.pubkeyHash === ctx.pubkeyHash) {
            throw new TRPCError({
                code: "BAD_REQUEST",
                message: "Cannot remove yourself. Use leave or delete instead."
            });
        }

        const { data: keyVersion, error } = await supabase.rpc("remove_vault_member", {
            p_vault_id: input.vaultId,
            p_owner_pubkey_hash: ctx.pubkeyHash,
            p_target_pubkey_hash: input.pubkeyHash,
            p_expected_key_version: input.expectedKeyVersion,
            p_encrypted_previous_vault_key: input.encryptedPreviousVaultKey,
            p_member_keys: input.memberKeys.map((key) => ({
                pubkey_hash: key.pubkeyHash,
                encrypted_vault_key: key.encryptedVaultKey
            }))
        });
        if (error?.code === "PT409")
            throw new TRPCError({
                code: "CONFLICT",
                message: "Vault membership changed. Refresh and try again."
            });
        if (error) {
            throw new TRPCError({
                code: error.code === "42501" ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR",
                message: "Unable to remove vault member"
            });
        }
        if (!keyVersion) throw new TRPCError({ code: "NOT_FOUND", message: "Member not found" });
        return { success: true, keyVersion };
    })
});
