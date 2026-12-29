/**
 * Sync Router
 *
 * Handles CRDT synchronization with the new vault persistence architecture.
 *
 * New architecture (Phase 6a):
 * - vault_ops: ALL ops stored forever (server source of truth)
 * - vault_snapshots: latest shallow snapshot per vault (fast cold start)
 * - vault_snapshot_history: three prior encrypted snapshots for exceptional recovery
 * - Server decides whether to return ops or tell client to use snapshot
 * - Client creates snapshots (server can't decrypt)
 *
 * Schema:
 * - vault_ops: id, vault_id, version_vector, encrypted_data, author_pubkey_hash, created_at
 * - vault_snapshots: id, vault_id, version_vector, encrypted_data, updated_at (unique per vault)
 *
 * NOTE: Until database migration is run and types regenerated, some queries use
 * explicit type assertions. Run `run db types` after migration.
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

// Keep PostgREST's ID filter short enough for proxy request lines.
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

// PostgREST may cap a response below the requested range. Freeze the target count on
// the first page and advance by actual rows so smaller configured caps also work.
async function* readOpPages<Row>(
    fetchPage: (
        start: number,
        end: number
    ) => PromiseLike<{
        data: Row[] | null;
        count: number | null;
        error: unknown;
    }>
) {
    const pageSize = 1000;
    let start = 0;
    let total: number | undefined;
    do {
        const { data, count, error } = await fetchPage(
            start,
            Math.min(start + pageSize, total ?? Infinity) - 1
        );
        total ??= count ?? undefined;
        if (error || !data || total == null || (data.length === 0 && start < total)) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to load synchronization data"
            });
        }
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

        // Verify membership
        const { data: membership, error: memberError } = await supabase
            .from("vault_memberships")
            .select("vault_id")
            .eq("vault_id", input.vaultId)
            .eq("pubkey_hash", ctx.pubkeyHash)
            .single();

        if (memberError || !membership) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or access denied"
            });
        }

        // Get snapshot (use existing columns that are known to exist)
        const { data: snapshotRaw, error: snapshotError } = await supabase
            .from("vault_snapshots")
            .select(
                "id, version, hlc_timestamp, encrypted_data, created_at, version_vector, updated_at"
            )
            .eq("vault_id", input.vaultId)
            .order("version", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (snapshotError) {
            throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Unable to load synchronization snapshot"
            });
        }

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
            const { data, error } = await supabase
                .from("vault_snapshot_history")
                .select(
                    "encrypted_data, version_vector, vaults!inner(vault_memberships!inner(pubkey_hash))"
                )
                .eq("vault_id", input.vaultId)
                .is("vaults.deleted_at", null)
                .eq("vaults.vault_memberships.pubkey_hash", ctx.pubkeyHash)
                .order("id", { ascending: false })
                .range(input.index, input.index)
                .maybeSingle();
            if (error)
                throw new TRPCError({
                    code: "INTERNAL_SERVER_ERROR",
                    message: "Unable to load recovery snapshot"
                });
            if (!data) return null;
            return { encryptedData: data.encrypted_data, versionVector: data.version_vector };
        }),

    /** Only an empty client without pending edits may bootstrap from a snapshot. */
    getUpdates: protectedProcedure.input(getUpdatesInput).query(async ({ ctx, input }) => {
        const supabase = await createSupabaseClient();

        // Verify membership
        const { data: membership, error: memberError } = await supabase
            .from("vault_memberships")
            .select("vault_id, vaults:vault_id!inner(genesis_op_id)")
            .eq("vault_id", input.vaultId)
            .eq("pubkey_hash", ctx.pubkeyHash)
            .single();

        if (memberError || !membership) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or access denied"
            });
        }

        if (!input.hasUnpushed && input.versionVector === EMPTY_ENCODED_VERSION_VECTOR) {
            const { data: snapshot } = await supabase
                .from("vault_snapshots")
                .select("version_vector")
                .eq("vault_id", input.vaultId)
                .maybeSingle();
            // If the current cache disappeared, let the client try archived snapshots
            // before sending every encrypted operation to an empty document.
            const previous = snapshot
                ? null
                : await supabase
                      .from("vault_snapshot_history")
                      .select("version_vector")
                      .eq("vault_id", input.vaultId)
                      .order("id", { ascending: false })
                      .limit(1)
                      .maybeSingle();
            if (previous?.error)
                throw new TRPCError({
                    code: "INTERNAL_SERVER_ERROR",
                    message: "Unable to check recovery snapshots"
                });
            const bootstrap = snapshot ?? previous?.data;
            if (bootstrap) {
                return {
                    type: "use_snapshot" as const,
                    snapshotVersionVector: bootstrap.version_vector
                };
            }
        }

        const pages = readOpPages((start, end) =>
            supabase
                .from("vault_ops")
                .select(
                    "id, version_vector, author_pubkey_hash, created_at",
                    start === 0 ? { count: "exact" } : {}
                )
                .eq("vault_id", input.vaultId)
                .order("created_at", { ascending: true })
                .order("id", { ascending: true })
                .range(start, end)
        );
        const genesisId = membership.vaults.genesis_op_id;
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
                    const payloads = readOpPages((start, end) =>
                        supabase
                            .from("vault_ops")
                            .select("id, encrypted_data", start === 0 ? { count: "exact" } : {})
                            .eq("vault_id", input.vaultId)
                            .in("id", ids)
                            .order("id", { ascending: true })
                            .range(start, Math.min(end, ids.length - 1))
                    );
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

        // Verify membership
        const { data: membership, error: memberError } = await supabase
            .from("vault_memberships")
            .select("vault_id")
            .eq("vault_id", input.vaultId)
            .eq("pubkey_hash", ctx.pubkeyHash)
            .single();

        if (memberError || !membership) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or access denied"
            });
        }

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

        // Verify membership
        const { data: membership, error: memberError } = await supabase
            .from("vault_memberships")
            .select("vault_id")
            .eq("vault_id", input.vaultId)
            .eq("pubkey_hash", ctx.pubkeyHash)
            .single();

        if (memberError || !membership) {
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Vault not found or access denied"
            });
        }

        // Get snapshot info
        const { data: snapshotRaw } = await supabase
            .from("vault_snapshots")
            .select("id, version, hlc_timestamp, created_at, version_vector, updated_at")
            .eq("vault_id", input.vaultId)
            .order("version", { ascending: false })
            .limit(1)
            .maybeSingle();

        const snapshot = snapshotRaw;

        const pages = readOpPages((start, end) =>
            supabase
                .from("vault_ops")
                .select("encrypted_data", start === 0 ? { count: "exact" } : {})
                .eq("vault_id", input.vaultId)
                .order("created_at", { ascending: true })
                .order("id", { ascending: true })
                .range(start, end)
        );
        let opsSinceSnapshot = 0;
        let bytesSinceSnapshot = 0;
        for await (const page of pages) {
            opsSinceSnapshot += page.length;
            bytesSinceSnapshot += page.reduce((sum, op) => sum + op.encrypted_data.length, 0);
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
