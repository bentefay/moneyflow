/**
 * Invite Router
 *
 * Handles vault invitation creation and acceptance using zero-knowledge design.
 *
 * How invites work:
 * 1. Owner creates invite with ephemeral pubkey (derived from invite secret)
 * 2. Invite secret is shared via URL fragment (never sent to server)
 * 3. Recipient derives pubkey from secret and looks up invite
 * 4. Recipient uses invite secret to unwrap vault key and joins vault
 * 5. Recipient's enc_public_key is stored for future vault re-keying
 */

import { TRPCError } from "@trpc/server";
import { Temporal } from "temporal-polyfill";

import { verifyStringSignature } from "@/lib/crypto/signing";
import { createSupabaseClient } from "@/lib/supabase/server";
import { invitationStatement } from "@/lib/vault/invite-proof";

import {
    inviteAcceptInput,
    inviteCreateInput,
    inviteGetByPubkeyInput,
    inviteGetByPubkeyOutput,
    inviteListInput,
    inviteRevokeInput
} from "../schemas/invite";
import { vaultRoleSchema } from "../schemas/vault";
import { protectedProcedure, publicProcedure, router } from "../trpc";

export const inviteRouter = router({
    /**
     * Create an invite for a vault.
     *
     * Only vault owner can create invites.
     * Client generates ephemeral keypair from invite secret and provides:
     * - invitePubkey: public key for looking up the invite
     * - encryptedVaultKey: vault key wrapped with invite pubkey
     */
    create: protectedProcedure.input(inviteCreateInput).mutation(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        const { data: invite, error: insertError } = await supabase
            .rpc("create_vault_invite", {
                p_vault_id: input.vaultId,
                p_owner_pubkey_hash: ctx.pubkeyHash,
                p_invite_pubkey: input.invitePubkey,
                p_redemption_pubkey: input.redemptionPubkey,
                p_encrypted_vault_key: input.encryptedVaultKey,
                p_role: input.role,
                p_expiry_hours: input.expiresInHours,
                p_confirm_owner: input.confirmOwner,
                p_key_version: input.keyVersion
            })
            .maybeSingle();

        if (insertError) {
            // Duplicate pubkey means duplicate invite secret (very unlikely)
            if (insertError.code === "23505") {
                throw new TRPCError({
                    code: "CONFLICT",
                    message: "Invite already exists (regenerate secret)"
                });
            }
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to create invite"
            });
        }

        if (!invite) {
            throw new TRPCError({
                code: "FORBIDDEN",
                message: "Unable to create invite for this vault"
            });
        }
        return {
            inviteId: invite.id,
            expiresAt: invite.expires_at
        };
    }),

    /**
     * Get invite details by pubkey.
     *
     * Client derives pubkey from invite secret and looks up the invite.
     * Returns encrypted vault key that can be unwrapped with invite secret.
     */
    getByPubkey: publicProcedure
        .input(inviteGetByPubkeyInput)
        .output(inviteGetByPubkeyOutput)
        // POST on both hops keeps the lookup key out of request URLs.
        .mutation(async ({ input }) => {
            const supabase = await createSupabaseClient();
            const { data: invite, error } = await supabase
                .rpc("lookup_vault_invite", {
                    p_invite_pubkey: input.invitePubkey
                })
                .maybeSingle();
            if (error && error.code !== "PGRST116") {
                throw new TRPCError({
                    code: "INTERNAL_SERVER_ERROR",
                    message: "Unable to load invite"
                });
            }
            if (error || !invite?.sender_key) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Invalid invite" });
            }

            // Check if expired
            if (
                Temporal.Instant.compare(
                    Temporal.Instant.from(invite.expires_at),
                    Temporal.Now.instant()
                ) < 0
            ) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Invalid invite"
                });
            }

            // Narrow the persisted role at the DB boundary rather than casting.
            const role = vaultRoleSchema.safeParse(invite.role);
            if (!role.success) {
                throw new TRPCError({
                    code: "INTERNAL_SERVER_ERROR",
                    message: "Unable to load invite"
                });
            }

            return {
                inviteId: invite.id,
                vaultId: invite.vault_id,
                encryptedVaultKey: invite.encrypted_vault_key,
                senderEncPublicKey: invite.sender_key,
                role: role.data,
                expiresAt: invite.expires_at
            };
        }),

    /**
     * Accept an invite to join a vault.
     *
     * Client unwraps vault key using invite secret and re-wraps for their pubkey.
     * Also provides their enc_public_key for future vault re-keying operations.
     */
    accept: protectedProcedure.input(inviteAcceptInput).mutation(async ({ ctx, input }) => {
        const verified = await verifyStringSignature(
            invitationStatement(input, ctx.pubkeyHash),
            input.proof,
            input.redemptionPubkey
        );
        if (!verified) throw new TRPCError({ code: "NOT_FOUND", message: "Invalid invite" });

        const supabase = await createSupabaseClient();
        const { data: accepted, error: acceptError } = await supabase
            .rpc("accept_vault_invite", {
                p_invite_id: input.inviteId,
                p_vault_id: input.vaultId,
                p_role: input.role,
                p_redemption_pubkey: input.redemptionPubkey,
                p_invite_pubkey: input.invitePubkey,
                p_pubkey_hash: ctx.pubkeyHash,
                p_encrypted_vault_key: input.encryptedVaultKey,
                p_enc_public_key: input.encPublicKey
            })
            .maybeSingle();

        if (acceptError || !accepted) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Invalid invite" });
        }

        return {
            vaultId: accepted.vault_id,
            role: accepted.role
        };
    }),

    /**
     * List active invites for a vault.
     *
     * Only vault owner can see invites.
     */
    list: protectedProcedure.input(inviteListInput).query(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        // Verify ownership via membership
        const { data: membership, error: memberError } = await supabase
            .from("vault_memberships")
            .select("role")
            .eq("vault_id", input.vaultId)
            .eq("pubkey_hash", ctx.pubkeyHash)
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
                message: "Only the owner can view invites"
            });
        }

        const { data: invites, error: listError } = await supabase
            .from("vault_invites")
            .select("id, role, expires_at, created_at")
            .not("redemption_pubkey", "is", null)
            .eq("vault_id", input.vaultId)
            .order("created_at", { ascending: false });

        if (listError) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to list invites"
            });
        }

        return (invites ?? []).map((invite) => ({
            id: invite.id,
            role: invite.role,
            expiresAt: invite.expires_at,
            createdAt: invite.created_at,
            isExpired:
                Temporal.Instant.compare(
                    Temporal.Instant.from(invite.expires_at),
                    Temporal.Now.instant()
                ) < 0
        }));
    }),

    /**
     * Revoke an invite.
     *
     * Only vault owner can revoke invites.
     */
    revoke: protectedProcedure.input(inviteRevokeInput).mutation(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        const { data, error } = await supabase.rpc("revoke_vault_invite", {
            p_invite_id: input.inviteId,
            p_owner_pubkey_hash: ctx.pubkeyHash
        });
        if (error || !data)
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Invite not found or access denied"
            });
        return { success: true };
    })
});
