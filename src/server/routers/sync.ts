/**
 * Sync Router
 *
 * Handles CRDT synchronization with the new vault persistence architecture.
 *
 * New architecture (Phase 6a):
 * - vault_ops: ALL ops stored forever (server source of truth)
 * - vault_snapshots: latest shallow snapshot per vault (fast cold start)
 * - vault_snapshot_history: four prior encrypted snapshots for exceptional recovery
 * - Server decides whether to return ops or tell client to use snapshot
 * - Client creates snapshots (server can't decrypt)
 *
 * Schema:
 * - vault_ops: id, vault_id, version_vector, encrypted_data, author_pubkey_hash, created_at
 * - vault_snapshots: id, vault_id, version_vector, encrypted_data, updated_at (unique per vault)
 */

import { TRPCError } from "@trpc/server";
import { VersionVector } from "loro-crdt";

import { createSupabaseClient } from "@/lib/supabase/server";

import {
    getRecoverySnapshotInput,
    getSnapshotInput,
    getUpdatesInput,
    pushOpsInput,
    pushSnapshotInput,
    type SaveSnapshotInput,
    saveSnapshotInput,
    syncStatusInput
} from "../schemas/sync";
import { protectedProcedure, router } from "../trpc";

// Match the bounded ciphertext lookup in read_sync_ops.
const CIPHERTEXT_BATCH_SIZE = 100;

function decodeVector(encoded: string): VersionVector | undefined {
    // Buffer tolerates invalid base64 and Loro can decode a prefix. Neither is proof of coverage.
    const bytes = Buffer.from(encoded, "base64");
    if (!bytes.length || bytes.toString("base64") !== encoded) return undefined;
    try {
        const vector = VersionVector.decode(bytes);
        if (
            vector.length() === 0 ||
            vector.encode().length !== bytes.length ||
            Array.from(vector.toJSON().values()).some((counter) => counter <= 0)
        ) {
            vector.free();
            return undefined;
        }
        return vector;
    } catch {
        // Legacy clocks and malformed vectors must still deliver their operations.
        return undefined;
    }
}

function isCovered(client: VersionVector | undefined, encoded: string) {
    if (!client) return false;
    const operation = decodeVector(encoded);
    if (!operation) return false;
    try {
        const comparison = client.compare(operation);
        return comparison !== undefined && comparison >= 0;
    } finally {
        operation.free();
    }
}

/**
 * The version vector a client sends before it has imported anything.
 *
 * The client encodes Loro's `VersionVector` via `doc.version().encode()` and base64s the result.
 * An empty vector encodes to the single byte `0x00`, which is `"AA=="` in standard base64. Treating
 * it as "fresh" is what lets a just-created vault serve its initial snapshot instead of an empty
 * op list.
 */
const EMPTY_ENCODED_VERSION_VECTOR = "AA==";

type SyncClient = Awaited<ReturnType<typeof createSupabaseClient>>;

function readScope(
    ctx: { pubkeyHash: string; delegation?: { id: string } | null },
    vaultId: string
) {
    return {
        p_pubkey_hash: ctx.pubkeyHash,
        p_vault_id: vaultId,
        p_delegation_id: ctx.delegation?.id
    };
}

type SyncScope = ReturnType<typeof readScope>;

async function requireMembership(supabase: SyncClient, scope: SyncScope) {
    const { data, error } = await supabase
        .rpc("read_vault_memberships", scope)
        .select("vault_id, genesis_op_id")
        .single();
    if (error || !data)
        throw new TRPCError({ code: "NOT_FOUND", message: "Vault not found or access denied" });
    return data;
}

function readFailure(error: { code: string } | null): never {
    if (error?.code === "42501")
        throw new TRPCError({ code: "FORBIDDEN", message: "Vault access denied" });
    throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Unable to load synchronization data"
    });
}

async function readSnapshot(
    supabase: SyncClient,
    scope: SyncScope,
    index: number,
    includeData: boolean
) {
    const { data, error } = await supabase
        .rpc("read_sync_snapshot", {
            ...scope,
            p_index: index,
            p_include_data: includeData
        })
        .maybeSingle();
    if (error) readFailure(error);
    return data;
}

// Freeze the first page count and advance by actual rows to tolerate lower PostgREST caps.
async function* readOpPages(supabase: SyncClient, scope: SyncScope, ids?: string[]) {
    let start = 0;
    let total: number | undefined;
    do {
        const limit = Math.min(1000, (total ?? ids?.length ?? 1000) - start);
        const { data, error } = await supabase.rpc("read_sync_ops", {
            ...scope,
            p_offset: start,
            p_limit: limit,
            p_ids: ids
        });
        if (error || !data) readFailure(error);
        total ??= data.length ? data[0].total_count : 0;
        if (total == null || (!data.length && start < total)) readFailure(null);
        yield data;
        start += data.length;
    } while (start < total);
}

async function saveAuthorizedSnapshot(
    pubkeyHash: string,
    delegationId: string | undefined,
    input: SaveSnapshotInput
) {
    const supabase = await createSupabaseClient();
    const { data, error } = await supabase.rpc("save_vault_snapshot", {
        p_pubkey_hash: pubkeyHash,
        p_delegation_id: delegationId,
        p_key_version: input.keyVersion,
        p_vault_id: input.vaultId,
        p_version: input.version,
        p_version_vector: input.versionVector,
        p_encrypted_data: input.encryptedData,
        p_hlc_timestamp: input.hlcTimestamp
    });
    if (error?.code === "PT409")
        throw new TRPCError({ code: "CONFLICT", message: "Vault key changed" });
    if (error) {
        throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Unable to save synchronization snapshot"
        });
    }
    if (!data) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Vault not found or access denied" });
    }
    return data;
}

export const syncRouter = router({
    /**
     * Get the latest snapshot for a vault.
     *
     * Returns the full encrypted CRDT state with version vector.
     */
    getSnapshot: protectedProcedure.input(getSnapshotInput).query(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        const scope = readScope(ctx, input.vaultId);
        await requireMembership(supabase, scope);
        const snapshotRaw = await readSnapshot(supabase, scope, -1, true);

        if (!snapshotRaw) {
            return null;
        }

        return {
            id: snapshotRaw.id,
            versionVector: snapshotRaw.version_vector,
            encryptedData: snapshotRaw.encrypted_data,
            updatedAt: snapshotRaw.updated_at,
            // Legacy fields for backward compatibility
            version: snapshotRaw.version,
            hlcTimestamp: snapshotRaw.hlc_timestamp,
            createdAt: snapshotRaw.created_at
        };
    }),

    /** Return one prior snapshot. Check current membership in the same read as the ciphertext. */
    getRecoverySnapshot: protectedProcedure
        .input(getRecoverySnapshotInput)
        .query(async ({ ctx, input }) => {
            const supabase = await createSupabaseClient();
            const data = await readSnapshot(
                supabase,
                readScope(ctx, input.vaultId),
                input.index,
                true
            );
            if (!data) return null;
            return { encryptedData: data.encrypted_data, versionVector: data.version_vector };
        }),

    /** Only an empty client without pending edits may bootstrap from a snapshot. */
    getUpdates: protectedProcedure.input(getUpdatesInput).query(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        const scope = readScope(ctx, input.vaultId);
        const membership = await requireMembership(supabase, scope);

        if (!input.hasUnpushed && input.versionVector === EMPTY_ENCODED_VERSION_VECTOR) {
            const bootstrap =
                (await readSnapshot(supabase, scope, -1, false)) ??
                (await readSnapshot(supabase, scope, 0, false));
            if (bootstrap) {
                return {
                    type: "use_snapshot" as const,
                    snapshotVersionVector: bootstrap.version_vector
                };
            }
        }

        const pages = readOpPages(supabase, scope);
        const genesisId = membership.genesis_op_id;
        let hasGenesis = false;
        const client = decodeVector(input.versionVector);
        const ops = [];
        try {
            for await (const page of pages) {
                // An empty vector requests every op. Check that the marker actually names
                // an operation in this vault before allowing snapshot-free recovery.
                if (genesisId && page.some((op) => op.id === genesisId)) hasGenesis = true;
                const missing = page.filter((op) => !isCovered(client, op.version_vector));
                for (let offset = 0; offset < missing.length; offset += CIPHERTEXT_BATCH_SIZE) {
                    const batch = missing.slice(offset, offset + CIPHERTEXT_BATCH_SIZE);
                    const ids = batch.map((op) => op.id);
                    const ciphertext = new Map<string, string>();
                    const payloads = readOpPages(supabase, scope, ids);
                    for await (const payload of payloads) {
                        for (const row of payload) ciphertext.set(row.id, row.encrypted_data);
                    }
                    // A filtered second query can return rows in a different order.
                    for (const op of batch) {
                        const encryptedData = ciphertext.get(op.id);
                        if (encryptedData == null)
                            throw new TRPCError({
                                code: "INTERNAL_SERVER_ERROR",
                                message: "Incomplete synchronization data"
                            });
                        ops.push({
                            id: op.id,
                            encryptedData,
                            versionVector: op.version_vector,
                            authorPubkeyHash: op.author_pubkey_hash,
                            createdAt: op.created_at
                        });
                    }
                }
            }
        } finally {
            client?.free();
        }
        return { type: "ops" as const, ops, hasGenesis };
    }),

    /**
     * Push multiple ops to server (batch insert).
     *
     * Ops are stored forever as source of truth.
     * Uses upsert with ON CONFLICT DO NOTHING for idempotency.
     */
    pushOps: protectedProcedure.input(pushOpsInput).mutation(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        const scope = readScope(ctx, input.vaultId);
        await requireMembership(supabase, scope);

        if (input.ops.length === 0) {
            return { insertedIds: [] };
        }

        const { data: inserted, error: insertError } = await supabase.rpc("append_vault_ops", {
            p_vault_id: input.vaultId,
            p_author_pubkey_hash: ctx.pubkeyHash,
            p_delegation_id: ctx.delegation?.id,
            p_key_version: input.keyVersion,
            p_ops: input.ops.map((op) => ({
                id: op.id,
                encrypted_data: op.encryptedData,
                version_vector: op.versionVector
            }))
        });

        if (insertError?.code === "PT409")
            throw new TRPCError({ code: "CONFLICT", message: "Vault key changed" });
        if (insertError) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to save synchronization operations"
            });
        }

        return {
            insertedIds: inserted ?? []
        };
    }),

    /**
     * Push a new snapshot (client creates when threshold exceeded).
     *
     * Uses UPSERT since there's only one snapshot per vault.
     */
    pushSnapshot: protectedProcedure.input(pushSnapshotInput).mutation(async ({ ctx, input }) => {
        await saveAuthorizedSnapshot(ctx.pubkeyHash, ctx.delegation?.id, {
            ...input,
            version: 1,
            hlcTimestamp: new Date().toISOString()
        });
        return { success: true };
    }),

    /**
     * Get current sync status for a vault.
     *
     * Returns info about snapshot, ops count, and bytes for UI display.
     */
    getSyncStatus: protectedProcedure.input(syncStatusInput).query(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        const scope = readScope(ctx, input.vaultId);
        await requireMembership(supabase, scope);
        const snapshot = await readSnapshot(supabase, scope, -1, false);
        const pages = readOpPages(supabase, scope);

        let opsSinceSnapshot = 0;
        let bytesSinceSnapshot = 0;
        for await (const page of pages) {
            opsSinceSnapshot += page.length;
            bytesSinceSnapshot += page.reduce((sum, op) => sum + op.byte_count, 0);
        }

        return {
            hasSnapshot: !!snapshot,
            snapshotVersionVector: snapshot?.version_vector ?? null,
            snapshotUpdatedAt: snapshot?.updated_at ?? snapshot?.created_at ?? null,
            opsSinceSnapshot,
            bytesSinceSnapshot,
            // Legacy fields
            latestSnapshotId: snapshot?.id ?? null,
            latestSnapshotVersion: snapshot?.version ?? null,
            latestSnapshotHlc: snapshot?.hlc_timestamp ?? null,
            latestSnapshotAt: snapshot?.created_at ?? null,
            pendingUpdateCount: opsSinceSnapshot
        };
    }),

    // =========================================================================
    // DEPRECATED PROCEDURES - kept for backward compatibility
    // =========================================================================

    /**
     * @deprecated Use pushSnapshot for new code
     * Save a new snapshot (legacy version-based)
     */
    saveSnapshot: protectedProcedure.input(saveSnapshotInput).mutation(async ({ ctx, input }) => {
        return {
            snapshotId: await saveAuthorizedSnapshot(ctx.pubkeyHash, ctx.delegation?.id, input)
        };
    })
});
