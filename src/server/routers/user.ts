/**
 * User Router
 *
 * Handles verified user identity registration and vault membership lookup.
 *
 * Authentication Model:
 * - Key-only auth via Ed25519 signatures
 * - pubkey_hash is the user's permanent identity
 * - Registration requires a full identity signature
 *
 * Vault keys and content are stored in their normalized encrypted vault-scoped tables.
 */

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { createSupabaseClient } from "@/lib/supabase/server";

import { userGetOrCreateInput, userRegisterInput } from "../schemas/user";
import { protectedProcedure, router } from "../trpc";

// ============================================================================
// Error Handling Helpers
// ============================================================================

/**
 * Determine if an error is a connection/infrastructure issue.
 */
function isConnectionError(error: unknown): boolean {
    if (error instanceof Error) {
        const message = error.message.toLowerCase();
        return (
            message.includes("fetch failed") ||
            message.includes("econnrefused") ||
            message.includes("network") ||
            message.includes("timeout") ||
            message.includes("connection")
        );
    }
    return false;
}

/**
 * Handle database errors without exposing database details, identities or stored data.
 * This prevents leaking internal implementation details to clients.
 */
function handleDatabaseError(error: unknown, operation: string): never {
    console.error(`[${operation}] Database operation failed`);

    // Determine error category and throw sanitized error
    if (isConnectionError(error)) {
        throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Unable to connect to database"
        });
    }

    // Generic database error
    throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Database operation failed"
    });
}

// ============================================================================
// Router
// ============================================================================

const registrationRow = z.object({
    is_new: z.boolean(),
    updated_at: z.iso.datetime({ offset: true }).nullable()
});

/** The database resolves concurrent attempts without overwriting an existing registration. */
async function registerIdentity(verifiedHash: string) {
    try {
        const supabase = await createSupabaseClient();
        const { data, error } = await supabase
            .rpc("register_user_identity", { p_pubkey_hash: verifiedHash })
            .single();
        const row = registrationRow.safeParse(data);
        if (error || !row.success) throw new Error("Missing registration result");
        return { isNew: row.data.is_new, updatedAt: row.data.updated_at };
    } catch (error) {
        handleDatabaseError(error, "user.register");
    }
}

export const userRouter = router({
    register: protectedProcedure.input(userRegisterInput).mutation(async ({ ctx }) => {
        const { isNew } = await registerIdentity(ctx.pubkeyHash);
        return { success: true, isNew };
    }),

    getOrCreate: protectedProcedure
        .input(userGetOrCreateInput)
        .mutation(({ ctx }) => registerIdentity(ctx.pubkeyHash)),

    /**
     * Get current user's vaults.
     *
     * Returns all vaults the authenticated user is a member of,
     * including their role and encrypted vault key.
     */
    myVaults: protectedProcedure.query(async ({ ctx }) => {
        const supabase = await (async () => {
            try {
                return await createSupabaseClient();
            } catch (error) {
                handleDatabaseError(error, "user.myVaults:connect");
            }
        })();

        const { data, error } = await supabase
            .rpc("read_vault_memberships", {
                p_pubkey_hash: ctx.pubkeyHash,
                p_delegation_id: ctx.delegation?.id
            })
            .select(
                "vault_id, role, encrypted_vault_key, created_at, vault_created_at, key_version"
            );
        if (error) {
            handleDatabaseError(error, "user.myVaults:query");
        }

        return (data ?? []).map((row) => ({
            vault_id: row.vault_id,
            role: row.role,
            encrypted_vault_key: row.encrypted_vault_key,
            vaults: {
                id: row.vault_id,
                key_version: row.key_version,
                created_at: row.vault_created_at
            }
        }));
    })
});
