import { TRPCError } from "@trpc/server";

import { createSupabaseClient } from "@/lib/supabase/server";

import { delegateSessionInput, issuedDelegation, revokeSessionInput } from "../schemas/session";
import { protectedProcedure, router } from "../trpc";

export const sessionRouter = router({
    delegate: protectedProcedure.input(delegateSessionInput).mutation(async ({ ctx, input }) => {
        if (ctx.pubkeyHash === input.sessionPubkeyHash) {
            throw new TRPCError({
                code: "BAD_REQUEST",
                message: "A separate session key is required"
            });
        }
        const supabase = await createSupabaseClient();
        const { data, error } = await supabase.rpc("create_session_delegation", {
            p_pubkey_hash: ctx.pubkeyHash,
            p_vault_id: input.vaultId,
            p_key_version: input.keyVersion,
            p_duration_hours: input.durationHours,
            p_expires_by: input.expiresBy,
            p_session_pubkey_hash: input.sessionPubkeyHash,
            p_encrypted_vault_key: input.encryptedVaultKey
        });
        if (error?.code === "PT409")
            throw new TRPCError({ code: "CONFLICT", message: "Vault key changed" });
        const result = issuedDelegation.safeParse(data?.[0]);
        if (
            error ||
            !result.success ||
            (result.data.expires_at === "infinity") !== (input.durationHours === 0)
        ) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Unable to authorize this session" });
        }
        return { delegationId: result.data.delegation_id, expiresAt: result.data.expires_at };
    }),
    revoke: protectedProcedure.input(revokeSessionInput).mutation(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();
        const { data, error } = await supabase.rpc("revoke_session_delegation", {
            p_pubkey_hash: ctx.pubkeyHash,
            p_delegation_id: input.delegationId
        });
        if (error) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to revoke session"
            });
        }
        return { revoked: data === true };
    })
});
