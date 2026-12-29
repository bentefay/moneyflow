/**
 * IndexedDB Persistence Layer
 *
 * Local cache for vault ops and snapshots. Mirrors server structure
 * with additional `pushed` flag to track sync status.
 *
 * Design decisions:
 * - Immediate writes on local changes (crash safety)
 * - Track `pushed` flag to know what needs syncing
 * - Server is source of truth; this is a cache
 */

import { type DBSchema, type IDBPDatabase, openDB } from "idb";

import type { OperationRange } from "./operation-ranges";

// ============================================
// Types
// ============================================

export interface LocalUpdate {
    /** Present only until the first upload claim. Never sent to the server. */
    typing_group?: string;
    ranges: OperationRange[];
    /** Missing on devices predating rotation, which always wrote version one. */
    key_version?: number;
    /** Unique ID (UUID) */
    id: string;
    /** Vault this op belongs to */
    vault_id: string;
    /** Local-only dependency hint on the first unacknowledged edit of a queue. */
    recovery_ceiling?: string;
    /** XChaCha20-Poly1305 encrypted op bytes (base64) */
    encrypted_data: string;
    /** Has this op been pushed to server? (0 = false, 1 = true for IndexedDB indexing) */
    pushed: 0 | 1;
    /** Local timestamp when op was created */
    created_at: number;
}

export interface LocalSnapshot {
    /** Vault this snapshot belongs to (also primary key) */
    vault_id: string;
    /** Loro version vector as JSON string */
    version_vector: string;
    /** XChaCha20-Poly1305 encrypted snapshot bytes (base64) */
    encrypted_data: string;
    /** When this snapshot was last updated */
    updated_at: number;
}

export interface SyncMeta {
    /** Key identifier */
    key: string;
    /** Vault ID */
    vault_id: string;
    /** Value (varies by key) */
    value: string | number | boolean;
}

// ============================================
// Database Schema
// ============================================

interface VaultDBSchema extends DBSchema {
    ops: {
        key: string; // op id
        value: LocalUpdate;
        indexes: {
            "by-vault": string;
            "by-vault-pushed": [string, number]; // [vault_id, pushed ? 1 : 0]
            "by-vault-created": [string, number]; // [vault_id, created_at]
        };
    };
    snapshots: {
        key: string; // vault_id
        value: LocalSnapshot;
    };
    sync_meta: {
        key: string; // compound key: vault_id:key
        value: SyncMeta;
    };
}

// ============================================
// Database Instance
// ============================================

const DB_NAME = "moneyflow-vault";
const DB_VERSION = 1;
const DB_OPEN_TIMEOUT_MS = 2000;

let dbInstance: IDBPDatabase<VaultDBSchema> | null = null;
let dbOpenPromise: Promise<IDBPDatabase<VaultDBSchema>> | null = null;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error(message)), timeoutMs);
        promise.then(
            (value) => {
                window.clearTimeout(timeout);
                resolve(value);
            },
            (error: unknown) => {
                window.clearTimeout(timeout);
                reject(error);
            }
        );
    });
}

/**
 * Get or create the IndexedDB instance
 */
export async function getDB(): Promise<IDBPDatabase<VaultDBSchema>> {
    if (dbInstance) {
        return dbInstance;
    }

    if (!dbOpenPromise) {
        let openedDb: IDBPDatabase<VaultDBSchema> | null = null;
        dbOpenPromise = openDB<VaultDBSchema>(DB_NAME, DB_VERSION, {
            upgrade(db) {
                // Ops store
                if (!db.objectStoreNames.contains("ops")) {
                    const opsStore = db.createObjectStore("ops", { keyPath: "id" });
                    opsStore.createIndex("by-vault", "vault_id");
                    opsStore.createIndex("by-vault-pushed", ["vault_id", "pushed"]);
                    opsStore.createIndex("by-vault-created", ["vault_id", "created_at"]);
                }

                // Snapshots store (one per vault)
                if (!db.objectStoreNames.contains("snapshots")) {
                    db.createObjectStore("snapshots", { keyPath: "vault_id" });
                }

                // Sync metadata store
                if (!db.objectStoreNames.contains("sync_meta")) {
                    db.createObjectStore("sync_meta", { keyPath: "key" });
                }
            },
            blocked() {
                console.warn("IndexedDB open is blocked by another MoneyTag tab");
            },
            blocking() {
                // Let another tab upgrade or delete the cache instead of leaving its request
                // blocked indefinitely.
                openedDb?.close();
                if (dbInstance === openedDb) dbInstance = null;
            },
            terminated() {
                if (dbInstance === openedDb) dbInstance = null;
            }
        })
            .then((db) => {
                openedDb = db;
                dbInstance = db;
                return db;
            })
            .catch((error: unknown) => {
                dbOpenPromise = null;
                throw error;
            });
    }

    return withTimeout(
        dbOpenPromise,
        DB_OPEN_TIMEOUT_MS,
        "Local vault storage is blocked by another tab or unavailable"
    );
}

/**
 * Close database connection (useful for testing)
 */
export async function closeDB(): Promise<void> {
    if (dbInstance) {
        dbInstance.close();
        dbInstance = null;
    }
    dbOpenPromise = null;
}

/**
 * Delete the entire database (useful for testing/reset)
 */
export async function deleteDB(): Promise<void> {
    await closeDB();
    await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(DB_NAME);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

// ============================================
// Op Operations
// ============================================

/**
 * Append a new op to IndexedDB (immediate write for crash safety)
 */
export async function appendOp(
    op: Omit<LocalUpdate, "pushed" | "created_at" | "recovery_ceiling"> & { pushed?: boolean },
    queueCeiling?: () => string | undefined
): Promise<void> {
    const db = await getDB();
    const fullOp: LocalUpdate = {
        ...op,
        pushed: op.pushed ? 1 : 0,
        created_at: Date.now()
    };
    const tx = db.transaction("ops", "readwrite");
    // Keep the check and append atomic across tabs. Never copy this hint to a
    // successor after partial acknowledgement: its dependencies may differ.
    if (
        !op.pushed &&
        queueCeiling &&
        (await tx.store.index("by-vault-pushed").getKey([op.vault_id, 0])) == null
    ) {
        try {
            const ceiling = queueCeiling();
            if (ceiling) fullOp.recovery_ceiling = ceiling;
        } catch {
            // A ranking hint is optional and must never prevent a durable append.
        }
    }
    await tx.store.put(fullOp);
    await tx.done;
}

/**
 * Get all unpushed ops for a vault
 */
export async function getUnpushedOps(vaultId: string): Promise<LocalUpdate[]> {
    const db = await getDB();
    // Query by compound index [vault_id, pushed=false]
    return db.getAllFromIndex("ops", "by-vault-pushed", [vaultId, 0]);
}

/**
 * Never resurrect a queue entry a concurrent tab has migrated or acknowledged.
 * Use a fresh transport UUID for changed ciphertext in case a prior ACK was lost.
 * The Loro update retains its own immutable CRDT identity.
 */
export async function replacePendingCiphertext(
    original: LocalUpdate,
    encryptedData: string,
    keyVersion: number
): Promise<LocalUpdate | null> {
    const db = await getDB();
    const tx = db.transaction("ops", "readwrite");
    const current = await tx.store.get(original.id);
    if (
        !current ||
        current.pushed !== 0 ||
        current.vault_id !== original.vault_id ||
        current.encrypted_data !== original.encrypted_data
    ) {
        await tx.done;
        return null;
    }
    const replacement = {
        ...current,
        id: crypto.randomUUID(),
        encrypted_data: encryptedData,
        key_version: keyVersion
    };
    await tx.store.add(replacement);
    await tx.store.delete(current.id);
    await tx.done;
    return replacement;
}

export interface TypingReplacement {
    originals: LocalUpdate[];
    encryptedData: string;
    ranges: OperationRange[];
}

/**
 * Atomically freeze every typing payload before its first network attempt. A
 * competing tab may already have replaced, acknowledged or rotated the rows.
 * In that case reuse the winner's immutable bytes and never send stale inputs.
 */
export async function claimTypingUploads(
    vaultId: string,
    keyVersion: number,
    observed: LocalUpdate[],
    replacements: TypingReplacement[]
): Promise<LocalUpdate[]> {
    const db = await getDB();
    const tx = db.transaction("ops", "readwrite");
    const pending = await tx.store.index("by-vault-pushed").getAll([vaultId, 0]);
    const current = new Map(
        pending.filter((op) => (op.key_version ?? 1) === keyVersion).map((op) => [op.id, op])
    );
    const eligible = (op: LocalUpdate) => {
        const row = current.get(op.id);
        return (
            row &&
            row.typing_group &&
            row.typing_group === op.typing_group &&
            row.encrypted_data === op.encrypted_data
        );
    };
    const writes: Promise<unknown>[] = [];
    for (const { originals, encryptedData, ranges } of replacements) {
        if (!originals.every(eligible)) continue;
        const first = originals[0];
        const replacement: LocalUpdate = {
            ...first,
            id: crypto.randomUUID(),
            encrypted_data: encryptedData,
            ranges
        };
        delete replacement.typing_group;
        writes.push(tx.store.add(replacement));
        current.set(replacement.id, replacement);
        for (const op of originals) {
            current.delete(op.id);
            writes.push(tx.store.delete(op.id));
        }
    }
    for (const op of observed) {
        if (!eligible(op)) continue;
        const single = { ...op };
        delete single.typing_group;
        current.set(op.id, single);
        writes.push(tx.store.put(single));
    }
    await Promise.all([...writes, tx.done]);
    return [...current.values()].filter((op) => !op.typing_group);
}

/** Check if vault has any unpushed ops */
export async function hasUnpushedOps(vaultId: string): Promise<boolean> {
    const db = await getDB();
    const count = await db.countFromIndex("ops", "by-vault-pushed", [vaultId, 0]);
    return count > 0;
}

/**
 * Mark ops as pushed (after successful server sync)
 */
export async function markOpsPushed(opIds: string[]): Promise<void> {
    const db = await getDB();
    const tx = db.transaction("ops", "readwrite");

    await Promise.all(
        opIds.map(async (id) => {
            const op = await tx.store.get(id);
            if (op && op.pushed === 0) {
                op.pushed = 1;
                delete op.recovery_ceiling;
                await tx.store.put(op);
            }
        })
    );

    await tx.done;
}

/**
 * Get all ops for a vault (for debugging/testing)
 */
export async function getAllOps(vaultId: string): Promise<LocalUpdate[]> {
    const db = await getDB();
    return db.getAllFromIndex("ops", "by-vault", vaultId);
}

/**
 * Get ops created after a certain timestamp
 */
export async function getOpsSince(vaultId: string, sinceTimestamp: number): Promise<LocalUpdate[]> {
    const db = await getDB();
    const range = IDBKeyRange.bound([vaultId, sinceTimestamp], [vaultId, Infinity]);
    return db.getAllFromIndex("ops", "by-vault-created", range);
}

/**
 * Count ops since last snapshot (for threshold checks)
 */
export async function countOpsSinceSnapshot(vaultId: string): Promise<{
    count: number;
    bytes: number;
}> {
    const db = await getDB();
    const snapshot = await db.get("snapshots", vaultId);
    const sinceTimestamp = snapshot?.updated_at ?? 0;

    const ops = await getOpsSince(vaultId, sinceTimestamp);

    return {
        count: ops.length,
        bytes: ops.reduce((sum, op) => sum + op.encrypted_data.length, 0)
    };
}

/**
 * Delete all ops for a vault (used when replacing with fresh snapshot)
 */
export async function clearOps(vaultId: string): Promise<void> {
    const db = await getDB();
    const tx = db.transaction("ops", "readwrite");
    const index = tx.store.index("by-vault");

    let cursor = await index.openCursor(vaultId);
    while (cursor) {
        await cursor.delete();
        cursor = await cursor.continue();
    }

    await tx.done;
}

// ============================================
// Snapshot Operations
// ============================================

/**
 * Save or update local snapshot for a vault
 */
export async function saveLocalSnapshot(
    snapshot: Omit<LocalSnapshot, "updated_at">
): Promise<void> {
    const db = await getDB();
    const fullSnapshot: LocalSnapshot = {
        ...snapshot,
        updated_at: Date.now()
    };
    await db.put("snapshots", fullSnapshot);
}

/**
 * Load local snapshot for a vault
 */
export async function loadLocalSnapshot(vaultId: string): Promise<LocalSnapshot | undefined> {
    const db = await getDB();
    return db.get("snapshots", vaultId);
}

/**
 * Delete local snapshot for a vault
 */
export async function deleteLocalSnapshot(vaultId: string): Promise<void> {
    const db = await getDB();
    await db.delete("snapshots", vaultId);
}

// ============================================
// Sync Metadata Operations
// ============================================

/**
 * Set sync metadata value
 */
export async function setSyncMeta(
    vaultId: string,
    key: string,
    value: string | number | boolean
): Promise<void> {
    const db = await getDB();
    await db.put("sync_meta", {
        key: `${vaultId}:${key}`,
        vault_id: vaultId,
        value
    });
}

/**
 * Get sync metadata value
 */
export async function getSyncMeta(
    vaultId: string,
    key: string
): Promise<string | number | boolean | undefined> {
    const db = await getDB();
    const meta = await db.get("sync_meta", `${vaultId}:${key}`);
    return meta?.value;
}

/**
 * Delete sync metadata for a vault
 */
export async function clearSyncMeta(vaultId: string): Promise<void> {
    const db = await getDB();
    const tx = db.transaction("sync_meta", "readwrite");

    let cursor = await tx.store.openCursor();
    while (cursor) {
        if (cursor.value.vault_id === vaultId) {
            await cursor.delete();
        }
        cursor = await cursor.continue();
    }

    await tx.done;
}

// ============================================
// Vault Cleanup
// ============================================

/**
 * Clear all local data for a vault
 */
export async function clearVaultData(vaultId: string): Promise<void> {
    await Promise.all([clearOps(vaultId), deleteLocalSnapshot(vaultId), clearSyncMeta(vaultId)]);
}
