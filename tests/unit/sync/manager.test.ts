import { LoroDoc } from "loro-crdt";
import { Mirror } from "loro-mirror";
import "fake-indexeddb/auto";
import { Temporal } from "temporal-polyfill";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getDefaultVaultState } from "@/lib/crdt/defaults";
import { insertTransaction } from "@/lib/crdt/mutations";
import { getAllTransactions } from "@/lib/crdt/queries";
import { vaultSchema } from "@/lib/crdt/schema";
import type { TransactionStore, VaultInput, VaultState } from "@/lib/crdt/schema";
import { decryptUpdate } from "@/lib/crdt/snapshot";
import { asMinorUnits } from "@/lib/domain/currency";
import { SyncManager } from "@/lib/sync/manager";
import type { SyncManagerOptions, SyncState } from "@/lib/sync/manager";
import {
    appendOp,
    closeDB,
    getAllOps,
    getUnpushedOps,
    hasUnpushedOps,
    markOpsPushed
} from "@/lib/sync/persistence";
import { prepareTypingUploads } from "@/lib/sync/typing";

import { seedEmptyVault } from "./empty-vault";

const realtime = vi.hoisted(() => ({
    subscribe: vi.fn(async () => undefined),
    unsubscribe: vi.fn(async () => undefined)
}));

vi.mock("@/lib/supabase/realtime", () => ({
    createVaultRealtimeSync: () => realtime
}));

let testCounter = 0;

function uniqueVaultId(): string {
    testCounter += 1;
    return `sync-manager-reconnect-${testCounter}-${Date.now()}`;
}

function createTrpc(
    pushUpdates: NonNullable<SyncManagerOptions["trpc"]>["sync"]["pushUpdates"]
): NonNullable<SyncManagerOptions["trpc"]> {
    return {
        sync: {
            getSnapshot: { query: vi.fn(async () => null) },
            getUpdates: {
                query: vi.fn(async () => ({ type: "ops" as const, ops: [] }))
            },
            pushUpdates,
            pushSnapshot: { mutate: vi.fn(async () => ({ success: true })) }
        }
    };
}

function createDeferred<Result>(): {
    promise: Promise<Result>;
    resolve: (result: Result) => void;
} {
    let resolvePromise: ((result: Result) => void) | undefined;
    const promise = new Promise<Result>((resolve) => {
        resolvePromise = resolve;
    });
    return {
        promise,
        resolve: (result) => resolvePromise?.(result)
    };
}

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(async () => {
    vi.restoreAllMocks();
    await closeDB();
});

describe("SyncManager browser reconnect", () => {
    it("encrypts, caches, and pushes one 1,000-row imported update without argument overflow", async () => {
        const vaultId = uniqueVaultId();
        await seedEmptyVault(vaultId);
        const key = new Uint8Array(32);
        const doc = new LoroDoc();
        const pushUpdates = vi.fn(async (input: { ops: Array<{ id: string }> }) => ({
            insertedIds: input.ops.map(({ id }) => id)
        }));
        const manager = new SyncManager({
            vaultId,
            pubkeyHash: "large-import-user",
            vaultKey: key,
            doc,
            trpc: createTrpc({ mutate: pushUpdates })
        });
        await manager.initialize();
        await vi.waitFor(() => expect(manager.state).toBe("idle"));
        const mirror = new Mirror({
            doc,
            schema: vaultSchema,
            initialState: getDefaultVaultState(),
            validateUpdates: true
        });
        const creationInstant = Temporal.Instant.from("2026-07-24T00:00:00Z");

        mirror.setState((state: VaultInput) => {
            state.imports["large-import"] = {
                id: "large-import",
                filename: "large.csv",
                transactionCount: 1000,
                createdAt: creationInstant,
                deletedAt: undefined
            };
            const store = state.transactions as unknown as TransactionStore;
            for (let index = 0; index < 1000; index += 1) {
                insertTransaction(store, {
                    transaction: {
                        id: `large-${index}`,
                        date: Temporal.PlainDate.from("2026-07-24"),
                        description: `Large imported transaction ${index} with deterministic payload`,
                        descriptionAliasId: undefined,
                        notes: "",
                        amount: asMinorUnits(index),
                        originalAmount: undefined,
                        accountId: "account-default",
                        tagIds: [],
                        statusId: "status-for-review",
                        importId: "large-import",
                        allocations: {},
                        creationInstant,
                        importRowIndex: index,
                        deletedAt: undefined
                    }
                });
            }
        });

        const persistenceResult = await manager.awaitLocalPersistence().then(
            () => ({ ok: true as const }),
            (error: unknown) => ({ ok: false as const, error })
        );
        if (persistenceResult.ok) {
            await manager.forceSync();
            const operations = await getAllOps(vaultId);
            expect(operations).toHaveLength(1);
            expect(operations[0].encrypted_data).not.toContain("Large imported transaction");
            expect(pushUpdates).toHaveBeenCalledOnce();

            const recovered = new LoroDoc();
            recovered.import(
                await decryptUpdate({ encryptedData: operations[0].encrypted_data }, key)
            );
            const recoveredMirror = new Mirror({
                doc: recovered,
                schema: vaultSchema,
                initialState: getDefaultVaultState(),
                validateUpdates: true
            });
            const recoveredTransactions = getAllTransactions(
                recoveredMirror.getState().transactions
            );
            expect(recoveredTransactions).toHaveLength(1000);
            expect(recoveredTransactions.map(({ id }) => id)).toContain("large-0");
            expect(recoveredTransactions.map(({ id }) => id)).toContain("large-999");
            expect(recoveredTransactions.every(({ importId }) => importId === "large-import")).toBe(
                true
            );
            recoveredMirror.dispose();
        }
        mirror.dispose();
        await manager.disconnect();
        expect(persistenceResult).toEqual({ ok: true });
    });

    it("forces only after every observed local update is encrypted and durably queued", async () => {
        const vaultId = uniqueVaultId();
        const { createEncryptedSnapshot } = await import("@/lib/crdt/snapshot");
        const { saveLocalSnapshot } = await import("@/lib/sync/persistence");
        const original = new LoroDoc();
        original.getMap("values").set("base", 0);
        original.commit();
        const base = await createEncryptedSnapshot(original, new Uint8Array(32), 1);
        await saveLocalSnapshot({
            vault_id: vaultId,
            encrypted_data: base.encryptedData,
            version_vector: base.metadata.versionVector
        });
        const ceilings: string[] = [];
        const doc = new LoroDoc();
        const queuedCounts: number[] = [];
        const pushUpdates = vi
            .fn<NonNullable<SyncManagerOptions["trpc"]>["sync"]["pushUpdates"]["mutate"]>()
            .mockImplementation(async () => {
                const pending = await getUnpushedOps(vaultId);
                queuedCounts.push(pending.length);
                for (const op of pending)
                    if (op.recovery_ceiling) ceilings.push(op.recovery_ceiling);
                return { insertedIds: [] };
            });
        const manager = new SyncManager({
            vaultId,
            pubkeyHash: "test-user",
            vaultKey: new Uint8Array(32),
            doc,
            trpc: createTrpc({ mutate: pushUpdates })
        });
        await manager.initialize();
        await vi.waitFor(() => expect(manager.state).toBe("idle"));

        doc.setPeerId("18446744073709551614");
        doc.getMap("values").set("first", "one");
        doc.commit({ origin: "system:migration" });
        doc.getMap("values").set("second", "two");
        doc.commit({ origin: "system:migration" });

        await manager.forceSync();

        expect(pushUpdates).toHaveBeenCalledOnce();
        expect(pushUpdates.mock.calls[0][0].ops).toHaveLength(2);
        expect(pushUpdates.mock.calls[0][0].ops.map((op) => op.ranges)).toEqual(
            expect.arrayContaining([
                [{ peerId: "18446744073709551614", start: 0, end: 1 }],
                [{ peerId: "18446744073709551614", start: 1, end: 2 }]
            ])
        );
        expect(ceilings).toEqual([base.metadata.versionVector]);
        for (const op of pushUpdates.mock.calls[0][0].ops)
            expect(Object.keys(op).sort()).toEqual(["encryptedData", "id", "ranges"]);
        expect(queuedCounts).toEqual([2]);
        expect(await getUnpushedOps(vaultId)).toEqual([]);
        await manager.disconnect();
    });

    it("keeps failed raw update A observable until online retry persists A and B exactly once", async () => {
        const vaultId = uniqueVaultId();
        await seedEmptyVault(vaultId);
        const key = new Uint8Array(32);
        const doc = new LoroDoc();
        const errors: Error[] = [];
        const pushedBatches: Array<Array<{ id: string; encryptedData: string }>> = [];
        const pushUpdates = vi
            .fn<NonNullable<SyncManagerOptions["trpc"]>["sync"]["pushUpdates"]["mutate"]>()
            .mockImplementation(async (input) => {
                pushedBatches.push(input.ops);
                return { insertedIds: input.ops.map((operation) => operation.id) };
            });
        const encryption = await import("@/lib/crypto/encryption");
        const encryptForStorage = vi
            .spyOn(encryption, "encryptForStorage")
            .mockRejectedValueOnce(new Error("controlled update A encryption failure"));
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const manager = new SyncManager({
            vaultId,
            pubkeyHash: "test-user",
            vaultKey: key,
            doc,
            trpc: createTrpc({ mutate: pushUpdates }),
            onError: (error) => errors.push(error)
        });
        await manager.initialize();
        await vi.waitFor(() => expect(manager.state).toBe("idle"));

        doc.getMap("values").set("update-a", "first plaintext value");
        doc.commit({ origin: "user:edit" });
        doc.getMap("values").set("update-b", "second plaintext value");
        doc.commit({ origin: "user:edit" });

        await expect(manager.awaitLocalPersistence()).rejects.toThrow(
            "controlled update A encryption failure"
        );
        await expect(manager.awaitLocalPersistence()).rejects.toThrow(
            "controlled update A encryption failure"
        );
        expect(manager.state).toBe("error");
        expect(errors).toHaveLength(1);
        expect(encryptForStorage).toHaveBeenCalledTimes(2);
        expect(await getAllOps(vaultId)).toHaveLength(1);
        expect(pushUpdates).not.toHaveBeenCalled();

        window.dispatchEvent(new Event("online"));

        await vi.waitFor(() => expect(pushUpdates).toHaveBeenCalledOnce());
        await vi.waitFor(async () => expect(await getUnpushedOps(vaultId)).toEqual([]));
        await expect(manager.awaitLocalPersistence()).resolves.toBeUndefined();
        expect(encryptForStorage).toHaveBeenCalledTimes(3);

        const durableOps = await getAllOps(vaultId);
        expect(durableOps).toHaveLength(2);
        expect(new Set(durableOps.map((operation) => operation.id)).size).toBe(2);
        expect(pushedBatches).toHaveLength(1);
        expect(new Set(pushedBatches[0].map((operation) => operation.id))).toEqual(
            new Set(durableOps.map((operation) => operation.id))
        );
        for (const operation of durableOps) {
            expect(operation.encrypted_data).not.toContain("plaintext value");
        }

        const recovered = new LoroDoc();
        for (const operation of durableOps) {
            recovered.import(await decryptUpdate({ encryptedData: operation.encrypted_data }, key));
        }
        expect(recovered.getMap("values").toJSON()).toEqual({
            "update-a": "first plaintext value",
            "update-b": "second plaintext value"
        });

        await manager.disconnect();
    });

    it("retries a genuinely failed throttled push when the browser comes online", async () => {
        const vaultId = uniqueVaultId();
        await seedEmptyVault(vaultId);
        const doc = new LoroDoc();
        const states: SyncState[] = [];
        const pushUpdates = vi
            .fn<NonNullable<SyncManagerOptions["trpc"]>["sync"]["pushUpdates"]["mutate"]>()
            .mockRejectedValueOnce(new Error("browser offline"))
            .mockResolvedValue({ insertedIds: [] });
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const manager = new SyncManager({
            vaultId,
            pubkeyHash: "test-user",
            vaultKey: new Uint8Array(32),
            doc,
            trpc: createTrpc({ mutate: pushUpdates }),
            onSyncStateChange: (state) => states.push(state)
        });
        await manager.initialize();
        await vi.waitFor(() => expect(manager.state).toBe("idle"));

        doc.getMap("values").set("name", "offline edit");
        doc.commit({ origin: "user:edit" });

        await manager.forceSync();
        expect(pushUpdates).toHaveBeenCalledTimes(1);
        expect(manager.state).toBe("error");
        expect(await hasUnpushedOps(vaultId)).toBe(true);

        window.dispatchEvent(new Event("online"));

        await vi.waitFor(() => expect(pushUpdates).toHaveBeenCalledTimes(2));
        await vi.waitFor(async () => expect(await hasUnpushedOps(vaultId)).toBe(false));
        expect(manager.state).toBe("idle");
        expect(states).toContain("error");
        expect(states).toContain("saving");
        expect(states.at(-1)).toBe("idle");

        await manager.disconnect();
    });

    it("coalesces reconnects during a push and removes its online listener on disconnect", async () => {
        const vaultId = uniqueVaultId();
        await seedEmptyVault(vaultId);
        const retry = createDeferred<{ insertedIds: string[] }>();
        let activeRequests = 0;
        let maximumActiveRequests = 0;
        let attempt = 0;
        const pushUpdates = vi.fn(async () => {
            activeRequests += 1;
            maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
            attempt += 1;
            try {
                if (attempt === 1) throw new Error("browser offline");
                return await retry.promise;
            } finally {
                activeRequests -= 1;
            }
        });
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const addEventListener = vi.spyOn(window, "addEventListener");
        const removeEventListener = vi.spyOn(window, "removeEventListener");
        const manager = new SyncManager({
            vaultId,
            pubkeyHash: "test-user",
            vaultKey: new Uint8Array(32),
            doc: new LoroDoc(),
            trpc: createTrpc({ mutate: pushUpdates })
        });
        await manager.initialize();
        await vi.waitFor(() => expect(manager.state).toBe("idle"));
        await appendOp({
            id: `${vaultId}-op`,
            vault_id: vaultId,
            encrypted_data: "encrypted",
            ranges: [{ peerId: "1", start: 0, end: 1 }],
            pushed: false
        });

        await manager.pushChanges();
        expect(pushUpdates).toHaveBeenCalledTimes(1);
        expect(manager.state).toBe("error");

        window.dispatchEvent(new Event("online"));
        await vi.waitFor(() => expect(pushUpdates).toHaveBeenCalledTimes(2));
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("online"));
        expect(maximumActiveRequests).toBe(1);

        retry.resolve({ insertedIds: [`${vaultId}-op`] });
        await vi.waitFor(async () => expect(await getUnpushedOps(vaultId)).toEqual([]));
        await vi.waitFor(() => expect(manager.state).toBe("idle"));
        expect(pushUpdates).toHaveBeenCalledTimes(2);
        expect(maximumActiveRequests).toBe(1);

        const onlineRegistration = addEventListener.mock.calls.find(
            ([eventName]) => eventName === "online"
        );
        expect(onlineRegistration).toBeDefined();
        await manager.disconnect();
        if (onlineRegistration) {
            expect(removeEventListener).toHaveBeenCalledWith("online", onlineRegistration[1]);
        }

        window.dispatchEvent(new Event("online"));
        expect(pushUpdates).toHaveBeenCalledTimes(2);
        expect(realtime.unsubscribe).toHaveBeenCalledTimes(1);
    });
});

describe("SyncManager after a vault key rotation", () => {
    it("recovers historical snapshots and sends old pending edits only as stable new ciphertext", async () => {
        const { createEncryptedSnapshot, createEncryptedUpdate } =
            await import("@/lib/crdt/snapshot");
        const { saveLocalSnapshot } = await import("@/lib/sync/persistence");
        const oldKey = new Uint8Array(32).fill(1);
        const current = new Uint8Array(32).fill(2);
        const vaultId = uniqueVaultId();
        const offline = new LoroDoc();
        offline.getMap("edits").set("old", 1);
        offline.commit();
        const snapshot = await createEncryptedSnapshot(offline, oldKey, 1);
        await saveLocalSnapshot({
            vault_id: vaultId,
            encrypted_data: snapshot.encryptedData,
            version_vector: snapshot.metadata.versionVector
        });
        const version = offline.oplogVersion();
        offline.getMap("edits").set("pending", 2);
        offline.commit();
        const update = await createEncryptedUpdate(offline, oldKey, 1, version);
        await appendOp(
            {
                id: "old",
                vault_id: vaultId,
                encrypted_data: update.encryptedData,
                ranges: update.ranges
            },
            () => snapshot.metadata.versionVector
        );
        const pushUpdates = vi
            .fn<NonNullable<SyncManagerOptions["trpc"]>["sync"]["pushUpdates"]["mutate"]>()
            .mockRejectedValueOnce(new Error("lost acknowledgement"))
            .mockResolvedValue({ insertedIds: [] });
        const doc = new LoroDoc();
        const manager = new SyncManager({
            vaultId,
            pubkeyHash: "remaining",
            doc,
            vaultKey: current,
            keyVersion: 2,
            previousKeys: [oldKey],
            trpc: createTrpc({ mutate: pushUpdates })
        });
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        try {
            await manager.initialize();
            expect(doc.getMap("edits").toJSON()).toEqual({ old: 1, pending: 2 });
            await vi.waitFor(() => expect(pushUpdates).toHaveBeenCalledOnce());
            const first = pushUpdates.mock.calls[0][0];
            expect(first.keyVersion).toBe(2);
            const migrated = first.ops[0];
            expect(migrated.id).not.toBe("old");
            expect(migrated.ranges).toEqual([{ peerId: offline.peerIdStr, start: 1, end: 2 }]);
            expect(Object.keys(migrated).sort()).toEqual(["encryptedData", "id", "ranges"]);
            expect(await decryptUpdate(migrated, current)).toEqual(
                await decryptUpdate(update, oldKey)
            );
            await expect(decryptUpdate(migrated, oldKey)).rejects.toThrow();
            expect(await getUnpushedOps(vaultId)).toMatchObject([
                {
                    id: migrated.id,
                    encrypted_data: migrated.encryptedData,
                    key_version: 2,
                    recovery_ceiling: snapshot.metadata.versionVector
                }
            ]);
            await manager.forceSync();
            expect(pushUpdates.mock.calls[1][0]).toEqual(first);
            expect(await getUnpushedOps(vaultId)).toEqual([]);
        } finally {
            await manager.disconnect();
        }
    });

    it("keeps queued local edits after a stale-version rejection and requests a fresh unlock", async () => {
        const vaultId = uniqueVaultId();
        await seedEmptyVault(vaultId);
        const onKeyVersionConflict = vi.fn();
        const doc = new LoroDoc();
        const denied = Object.assign(new Error("test value excluded from logging"), {
            data: { code: "CONFLICT" }
        });
        const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const manager = new SyncManager({
            vaultId,
            pubkeyHash: "stale",
            doc,
            vaultKey: new Uint8Array(32),
            onKeyVersionConflict,
            trpc: createTrpc({ mutate: vi.fn().mockRejectedValue(denied) })
        });
        try {
            await manager.initialize();
            doc.getMap("edits").set("offline", 1);
            doc.commit();
            await manager.pushChanges();
            expect(onKeyVersionConflict).toHaveBeenCalledOnce();
            expect(await getUnpushedOps(vaultId)).toHaveLength(1);
            expect(errorLog.mock.calls.flat()).not.toContain(denied);
            await manager.awaitDurableEdits();
        } finally {
            await manager.disconnect();
        }
    });
});

describe("SyncManager durable lock barrier", () => {
    it("keeps memory-only edits retryable when storage and transport both fail", async () => {
        const storage = await import("@/lib/sync/persistence");
        const write = vi
            .spyOn(storage, "appendOp")
            .mockRejectedValueOnce(new Error("blocked"))
            .mockRejectedValueOnce(new Error("still blocked"));
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const vaultId = uniqueVaultId();
        const doc = new LoroDoc();
        const key = new Uint8Array(32).fill(9);
        await seedEmptyVault(vaultId, key);
        const manager = new SyncManager({
            doc,
            vaultId,
            pubkeyHash: "fixture",
            vaultKey: key,
            trpc: createTrpc({ mutate: vi.fn().mockRejectedValue(new Error("offline")) })
        });
        try {
            await manager.initialize();
            doc.getMap("edits").set("unsent", "survives");
            doc.commit();
            await expect(manager.awaitDurableEdits()).rejects.toThrow();
            await expect(manager.retryDurableEdits()).rejects.toThrow();
            expect(await manager.hasUnsavedChanges()).toBe(true);
            await manager.retryDurableEdits();
            await manager.awaitDurableEdits();
            expect(write).toHaveBeenCalledTimes(3);
            const pending = await getUnpushedOps(vaultId);
            expect(pending).toHaveLength(1);
            const recovered = new LoroDoc();
            recovered.import(
                await decryptUpdate({ encryptedData: pending[0].encrypted_data }, key)
            );
            expect(recovered.getMap("edits").get("unsent")).toBe("survives");
        } finally {
            await manager.disconnect();
        }
    });
});

describe("snapshot catch-up", () => {
    it.each(["initial", "prefetched", "reconnect", "empty"])(
        "merges dependent operations after the %s snapshot without echoing edits",
        async (phase) => {
            const { createEncryptedSnapshot, createEncryptedUpdate } =
                await import("@/lib/crdt/snapshot");
            const key = new Uint8Array(32).fill(3);
            const source = new LoroDoc();
            if (phase !== "empty") {
                source.getMap("edits").set("first", 1);
                source.commit();
            }
            const snapshot = await createEncryptedSnapshot(source, key, 1);
            const version = source.oplogVersion();
            source.getMap("edits").set("second", 2);
            source.commit();
            const update = await createEncryptedUpdate(source, key, 1, version);
            const doc = new LoroDoc();
            const pushUpdates = vi.fn(async () => ({ insertedIds: [] }));
            const trpc = createTrpc({ mutate: pushUpdates });
            const versionVector = snapshot.metadata.versionVector;
            vi.mocked(trpc.sync.getSnapshot.query).mockResolvedValue({
                encryptedData: snapshot.encryptedData,
                versionVector: "stale-metadata"
            });
            if (phase === "prefetched") {
                const persistence = await import("@/lib/sync/persistence");
                vi.spyOn(persistence, "loadLocalSnapshot").mockRejectedValueOnce(
                    new Error("blocked")
                );
            }
            const query = vi.mocked(trpc.sync.getUpdates.query);
            const vaultId = uniqueVaultId();
            if (phase === "reconnect") {
                await seedEmptyVault(vaultId, key);
                query.mockResolvedValueOnce({ type: "ops", ops: [] });
            }
            if (phase !== "prefetched") {
                query.mockResolvedValueOnce({
                    type: "use_snapshot",
                    snapshotVersionVector: "stale-metadata"
                });
            }
            query.mockResolvedValueOnce({
                type: "ops",
                ops: [{ id: "later", encryptedData: update.encryptedData }]
            });
            const manager = new SyncManager({
                vaultId,
                pubkeyHash: "remaining",
                doc,
                vaultKey: key,
                trpc
            });
            try {
                await manager.initialize();
                await vi.waitFor(() => expect(manager.state).toBe("idle"));
                if (phase === "reconnect") await manager.forceSync();
                expect(doc.getMap("edits").toJSON()).toEqual(source.getMap("edits").toJSON());
                const mergeCall = phase === "prefetched" ? 1 : phase === "reconnect" ? 3 : 2;
                expect(query).toHaveBeenNthCalledWith(
                    mergeCall,
                    expect.objectContaining({
                        versionVector,
                        hasUnpushed: phase === "empty"
                    })
                );
                expect(query).toHaveBeenCalledTimes(mergeCall);
                expect(trpc.sync.getSnapshot.query).toHaveBeenCalledOnce();
                expect(pushUpdates).not.toHaveBeenCalled();
            } finally {
                await manager.disconnect();
            }
        }
    );
});

describe("background snapshot catch-up", () => {
    async function startPendingPull() {
        const { createEncryptedSnapshot } = await import("@/lib/crdt/snapshot");
        const { saveLocalSnapshot } = await import("@/lib/sync/persistence");
        const vaultId = uniqueVaultId();
        const key = new Uint8Array(32).fill(4);
        const source = new LoroDoc();
        source.getMap("edits").set("first", 1);
        source.commit();
        const snapshot = await createEncryptedSnapshot(source, key, 1);
        await saveLocalSnapshot({
            vault_id: vaultId,
            encrypted_data: snapshot.encryptedData,
            version_vector: "stale"
        });
        const doc = new LoroDoc();
        const states: SyncState[] = [];
        const trpc = createTrpc({ mutate: vi.fn(async () => ({ insertedIds: [] })) });
        const pull =
            Promise.withResolvers<Awaited<ReturnType<typeof trpc.sync.getUpdates.query>>>();
        vi.mocked(trpc.sync.getUpdates.query).mockReturnValueOnce(pull.promise);
        const manager = new SyncManager({
            vaultId,
            pubkeyHash: "remaining",
            vaultKey: key,
            doc,
            trpc,
            onSyncStateChange: (state) => states.push(state)
        });
        await manager.initialize();
        expect(manager.initialized).toBe(true);
        expect(doc.getMap("edits").get("first")).toBe(1);
        await vi.waitFor(() => expect(trpc.sync.getUpdates.query).toHaveBeenCalledOnce());
        expect(manager.state).toBe("syncing");
        return { manager, doc, pull, vaultId, states };
    }

    it("accepts durable local edits before the pull completes and prioritizes saves and errors", async () => {
        const { manager, doc, pull, vaultId } = await startPendingPull();
        try {
            doc.getMap("edits").set("local", 2);
            doc.commit();
            await manager.awaitDurableEdits();
            expect(await getUnpushedOps(vaultId)).toHaveLength(1);
            expect(manager.state).toBe("saving");
            pull.reject(new Error("offline"));
            await vi.waitFor(() => expect(manager.state).toBe("error"));
            await manager.pushChanges();
            expect(manager.state).toBe("error");
            await manager.forceSync();
            expect(manager.state).toBe("idle");
        } finally {
            await manager.disconnect();
        }
    });

    it("keeps error status when a pulled operation fails to import", async () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const { manager, pull, states } = await startPendingPull();
        try {
            pull.resolve({
                type: "ops",
                ops: [{ id: "invalid", encryptedData: "AA==" }]
            });
            await vi.waitFor(() => expect(manager.state).toBe("error"));
            expect(states).not.toContain("idle");
        } finally {
            await manager.disconnect();
        }
    });

    it("disconnects without waiting on transport and ignores late responses", async () => {
        const { manager, pull, states } = await startPendingPull();
        const before = states.slice();
        await manager.disconnect();
        pull.resolve({ type: "ops", ops: [] });
        await Promise.resolve();
        expect(states).toEqual(before);
    });
});

describe("atomic catch-up into a live vault", () => {
    it("merges both imported days and pending alias redo before notifying Mirror", async () => {
        const { createVaultMirror } = await import("@/lib/crdt/mirror");
        const {
            createDescriptionAlias,
            assignDescriptionAlias,
            removeAllDescriptionAliases,
            createAndAssignDescriptionAlias
        } = await import("@/lib/crdt/description-aliases");
        const { createEncryptedSnapshot, createEncryptedUpdate } =
            await import("@/lib/crdt/snapshot");
        const { saveLocalSnapshot } = await import("@/lib/sync/persistence");
        const { VaultUndoCoordinator } = await import("@/lib/crdt/undo");
        const key = new Uint8Array(32).fill(5);
        const vaultId = uniqueVaultId();
        const source = createVaultMirror();
        const snapshot = await createEncryptedSnapshot(source.doc, key, 1);
        await saveLocalSnapshot({
            vault_id: vaultId,
            encrypted_data: snapshot.encryptedData,
            version_vector: snapshot.metadata.versionVector
        });
        const beforeImport = source.doc.version();
        const date = Temporal.PlainDate.from("2026-07-02");
        const location = { accountId: "account-default", date, transactionId: "a" };
        source.mirror.setState((state: VaultState) => {
            createDescriptionAlias(state, { aliasId: "shared", name: "Shared" });
            for (const id of ["a", "b"]) {
                const day = id === "a" ? date : date.subtract({ days: 1 });
                insertTransaction(state.transactions, {
                    transaction: {
                        id,
                        date: day,
                        description: id,
                        descriptionAliasId: undefined,
                        originalAmount: undefined,
                        importId: undefined,
                        importRowIndex: undefined,
                        deletedAt: undefined,
                        notes: "",
                        amount: asMinorUnits(100),
                        accountId: location.accountId,
                        tagIds: [],
                        statusId: "status-for-review",
                        allocations: {},
                        creationInstant: Temporal.Instant.from("2026-07-24T00:00:00Z")
                    }
                });
                assignDescriptionAlias(state, {
                    aliasId: "shared",
                    location: { ...location, date: day, transactionId: id }
                });
            }
        });
        const imported = await createEncryptedUpdate(source.doc, key, 1, beforeImport);
        const beforeDelete = source.doc.version();
        source.mirror.setState((state: VaultState) => {
            removeAllDescriptionAliases(state, "shared");
        });
        const deleted = await createEncryptedUpdate(source.doc, key, 1, beforeDelete);
        const beforeOffline = source.doc.version();
        const undo = new VaultUndoCoordinator(source.doc);
        source.mirror.setState((state: VaultState) => {
            createAndAssignDescriptionAlias(state, {
                location,
                aliasId: "offline",
                name: "Offline novel"
            });
        });
        expect(undo.undo()).toBe(true);
        expect(undo.redo()).toBe(true);
        const pending = await createEncryptedUpdate(source.doc, key, 1, beforeOffline);
        await appendOp({
            vault_id: vaultId,
            id: "redo",
            encrypted_data: pending.encryptedData,
            ranges: pending.ranges
        });
        const pull = Promise.withResolvers<void>();
        const trpc = createTrpc({ mutate: vi.fn(async () => ({ insertedIds: ["redo"] })) });
        vi.mocked(trpc.sync.getUpdates.query).mockImplementationOnce(async () => {
            await pull.promise;
            return {
                type: "ops",
                ops: [imported, deleted].map((op, index) => ({
                    id: String(index),
                    encryptedData: op.encryptedData
                }))
            };
        });
        const doc = new LoroDoc();
        const manager = new SyncManager({
            vaultId,
            doc,
            vaultKey: key,
            pubkeyHash: "member",
            trpc
        });
        await manager.initialize();
        const { mirror } = createVaultMirror({ doc });
        const observed: string[][] = [];
        const unsubscribe = mirror.subscribe((state) => {
            observed.push(getAllTransactions(state.transactions).map((row) => row.id));
        });
        try {
            pull.resolve();
            await vi.waitFor(() => expect(manager.state).toBe("idle"));
            expect(doc.getMap("transactions").toJSON()).toEqual(
                source.doc.getMap("transactions").toJSON()
            );
            const rows = getAllTransactions(mirror.getState().transactions);
            expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
            expect(rows[0].descriptionAliasId).toBe("offline");
            expect(rows[1].descriptionAliasId).toBeUndefined();
            expect(observed).toEqual([["a", "b"]]);
        } finally {
            unsubscribe();
            mirror.dispose();
            undo.dispose();
            source.mirror.dispose();
            await manager.disconnect();
        }
    });
});

describe("local updates missing snapshot dependencies", () => {
    it.each([true, false])(
        "reports Saved only after all dependencies resolve (snapshot available: %s)",
        async (available) => {
            const { createEncryptedSnapshot, createEncryptedUpdate } =
                await import("@/lib/crdt/snapshot");
            const vaultId = uniqueVaultId();
            const key = new Uint8Array(32).fill(8);
            const source = new LoroDoc();
            source.getMap("edits").set("base", 1);
            source.commit();
            const snapshot = await createEncryptedSnapshot(source, key, 1);
            const from = source.version();
            source.getMap("edits").set("pending", 2);
            source.commit();
            const pending = await createEncryptedUpdate(source, key, 1, from);
            await appendOp({
                vault_id: vaultId,
                id: "pending",
                encrypted_data: pending.encryptedData,
                ranges: pending.ranges
            });
            const doc = new LoroDoc();
            const trpc = createTrpc({ mutate: vi.fn(async () => ({ insertedIds: ["pending"] })) });
            if (available)
                vi.mocked(trpc.sync.getSnapshot.query).mockResolvedValue({
                    encryptedData: snapshot.encryptedData,
                    versionVector: snapshot.metadata.versionVector
                });
            const manager = new SyncManager({
                vaultId,
                pubkeyHash: "member",
                trpc,
                doc,
                vaultKey: key
            });
            try {
                if (!available) {
                    await expect(manager.initialize()).rejects.toThrow("complete vault history");
                    expect(manager.state).toBe("error");
                    expect(await getUnpushedOps(vaultId)).toHaveLength(1);
                    return;
                }
                await manager.initialize();
                await vi.waitFor(() => expect(manager.state).toBe("idle"));
                expect(trpc.sync.getSnapshot.query).toHaveBeenCalledOnce();
                if (available)
                    expect(doc.getMap("edits").toJSON()).toEqual({ base: 1, pending: 2 });
            } finally {
                await manager.disconnect();
            }
        }
    );
});

describe("typing uploads", () => {
    async function setup() {
        const vaultId = uniqueVaultId();
        await seedEmptyVault(vaultId);
        const doc = new LoroDoc();
        const vaultKey = new Uint8Array(32);
        const push = vi
            .fn<NonNullable<SyncManagerOptions["trpc"]>["sync"]["pushUpdates"]["mutate"]>()
            .mockResolvedValue({ insertedIds: [] });
        const options = {
            vaultId,
            doc,
            vaultKey,
            pubkeyHash: "owner",
            trpc: createTrpc({ mutate: push })
        };
        const manager = new SyncManager(options);
        await manager.initialize();
        await vi.waitFor(() => expect(manager.state).toBe("idle"));
        const type = (value: string) =>
            manager.runTypingUpdate(() => {
                doc.getMap("row").set("notes", value);
                doc.commit({ origin: "user:edit" });
            });
        return { manager, doc, vaultId, vaultKey, push, type, options };
    }

    it("persists every commit, exports one compact ID-preserving run on blur and retries the frozen ciphertext", async () => {
        const { manager, doc, vaultId, vaultKey, push, type } = await setup();
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        push.mockRejectedValueOnce(new Error("lost acknowledgement"));
        try {
            for (const value of ["h", "he", "hel", "hell", "hello"]) type(value);
            await manager.awaitLocalPersistence();
            const originals = await getUnpushedOps(vaultId);
            expect(originals).toHaveLength(5);
            expect(push).not.toHaveBeenCalled();
            manager.flushPendingUpdates();
            manager.flushPendingUpdates();
            await vi.waitFor(() => expect(manager.state).toBe("error"));
            expect(push).toHaveBeenCalledOnce();
            const sent = push.mock.calls[0][0].ops;
            expect(sent).toHaveLength(1);
            const merged = sent[0];
            expect(merged.ranges).toEqual([{ peerId: doc.peerIdStr, start: 0, end: 5 }]);
            expect(merged.encryptedData.length).toBeLessThan(
                originals.reduce((n, o) => n + o.encrypted_data.length, 0)
            );
            expect(originals.map((op) => op.id)).not.toContain(merged.id);
            const replica = new LoroDoc();
            replica.import(await decryptUpdate(merged, vaultKey));
            expect(replica.toJSON()).toEqual(doc.toJSON());
            replica.checkout([{ peer: doc.peerIdStr, counter: 1 }]);
            expect(replica.getMap("row").get("notes")).toBe("he");
            expect(await getUnpushedOps(vaultId)).toMatchObject([
                { id: merged.id, encrypted_data: merged.encryptedData }
            ]);
            type("hello!");
            await manager.forceSync();
            expect(push.mock.calls[1][0].ops).toHaveLength(2);
            expect(push.mock.calls[1][0].ops).toContainEqual(merged);
            expect(await getUnpushedOps(vaultId)).toEqual([]);
        } finally {
            await manager.disconnect();
        }
    });

    it("keeps the two-second cadence while typing and flushes only newer counters on blur", async () => {
        const { manager, doc, type, push } = await setup();
        try {
            type("a");
            type("ab");
            await manager.awaitLocalPersistence();
            await new Promise((resolve) => setTimeout(resolve, 800));
            type("abc");
            await manager.awaitLocalPersistence();
            expect(push).not.toHaveBeenCalled();
            await vi.waitFor(() => expect(push).toHaveBeenCalledOnce(), { timeout: 1800 });
            expect(push.mock.calls[0][0].ops.map((op) => op.ranges)).toEqual([
                [{ peerId: doc.peerIdStr, start: 0, end: 3 }]
            ]);
            type("abcd");
            type("abcde");
            manager.flushPendingUpdates();
            await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(2));
            expect(push.mock.calls[1][0].ops.map((op) => op.ranges)).toEqual([
                [{ peerId: doc.peerIdStr, start: 3, end: 5 }]
            ]);
        } finally {
            await manager.disconnect();
        }
    });

    it("reuses one atomic claim across simultaneous attempts and a stale tab", async () => {
        const { manager, doc, type, vaultId, vaultKey } = await setup();
        try {
            doc.getMap("row").set("base", 1);
            doc.commit();
            await manager.forceSync();
            type("x");
            type("xy");
            await manager.awaitLocalPersistence();
            const stale = await getUnpushedOps(vaultId);
            const claim = () => prepareTypingUploads(doc, vaultId, vaultKey, 1, stale);
            const [a, b] = await Promise.all([claim(), claim()]);
            expect(a).toHaveLength(1);
            expect(a).toEqual(b);
            expect(a[0].recovery_ceiling).toBeDefined();
            expect(a[0].ranges).toEqual([{ peerId: doc.peerIdStr, start: 1, end: 3 }]);
            expect(await getUnpushedOps(vaultId)).toEqual(a);
            await manager.forceSync();
            expect(await claim()).toEqual([]);
        } finally {
            await manager.disconnect();
        }
    });

    it("freezes individual ciphertexts if a shallow root trimmed any requested counter", async () => {
        const { manager, doc, type, vaultId, vaultKey } = await setup();
        try {
            type("a");
            type("ab");
            type("abc");
            await manager.awaitLocalPersistence();
            const original = await getUnpushedOps(vaultId);
            const shallow = new LoroDoc();
            shallow.import(
                doc.export({ mode: "shallow-snapshot", frontiers: doc.oplogFrontiers() })
            );
            shallow.setPeerId(doc.peerIdStr);
            const singles = await prepareTypingUploads(shallow, vaultId, vaultKey, 1, original);
            expect(singles.map((op) => op.encrypted_data)).toEqual(
                original.map((op) => op.encrypted_data)
            );
            expect(singles.every((op) => !op.typing_group)).toBe(true);
            expect(await prepareTypingUploads(doc, vaultId, vaultKey, 1, original)).toEqual(
                singles
            );
        } finally {
            await manager.disconnect();
        }
    });

    it("leaves commits durable without starting an upload when disconnected during blur", async () => {
        const { manager, type, push, vaultId } = await setup();
        type("a");
        type("ab");
        manager.flushPendingUpdates();
        await manager.disconnect();
        expect(push).not.toHaveBeenCalled();
        expect(await getUnpushedOps(vaultId)).toHaveLength(2);
    });

    it("keeps memory-only typing IDs stable after storage and transport fail", async () => {
        const { manager, type, push } = await setup();
        const storage = await import("@/lib/sync/persistence");
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        vi.spyOn(storage, "appendOp").mockRejectedValueOnce(new Error("storage unavailable"));
        push.mockRejectedValueOnce(new Error("offline"));
        try {
            type("x");
            type("xy");
            manager.flushPendingUpdates();
            await vi.waitFor(() => expect(manager.state).toBe("error"));
            await expect(manager.awaitDurableEdits()).rejects.toThrow();
            expect(push.mock.calls[0][0].ops).toHaveLength(2);
            await manager.retryDurableEdits();
            expect(push.mock.calls[1][0]).toEqual(push.mock.calls[0][0]);
            await manager.awaitDurableEdits();
        } finally {
            await manager.disconnect();
        }
    });

    it("clears saving when another tab finishes its own queued edit after our upload", async () => {
        const { manager, type, push, vaultId } = await setup();
        const otherId = vaultId + "-other";
        push.mockImplementationOnce(async () => {
            await appendOp({
                id: otherId,
                vault_id: vaultId,
                encrypted_data: "encrypted",
                ranges: [{ peerId: "123", start: 0, end: 1 }],
                pushed: false
            });
            return { insertedIds: [] };
        });
        try {
            type("a");
            await manager.awaitLocalPersistence();
            manager.flushPendingUpdates();
            await vi.waitFor(async () =>
                expect((await getUnpushedOps(vaultId)).map((op) => op.id)).toEqual([otherId])
            );
            await markOpsPushed([otherId]);
            await vi.waitFor(() => expect(manager.state).toBe("idle"), { timeout: 3500 });
            expect(manager.pendingWork).toBe(false);
            expect(push).toHaveBeenCalledOnce();
        } finally {
            await manager.disconnect();
        }
    });

    it("queues blur during a previous upload and waits to send just the new counters", async () => {
        const { manager, type, push, doc } = await setup();
        const ack = createDeferred<{ insertedIds: string[] }>();
        push.mockReturnValueOnce(ack.promise);
        try {
            type("a");
            type("ab");
            manager.flushPendingUpdates();
            await vi.waitFor(() => expect(push).toHaveBeenCalledOnce());
            type("abc");
            type("abcd");
            manager.flushPendingUpdates();
            await manager.awaitLocalPersistence();
            expect(push).toHaveBeenCalledOnce();
            ack.resolve({ insertedIds: [] });
            await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(2));
            expect(push.mock.calls[1][0].ops.map((op) => op.ranges)).toEqual([
                [{ peerId: doc.peerIdStr, start: 2, end: 4 }]
            ]);
        } finally {
            await manager.disconnect();
        }
    });

    it("flushes after encryption and keeps unrelated commits separate", async () => {
        const { manager, doc, push, type } = await setup();
        try {
            type("1");
            type("12");
            doc.getMap("row").set("another", 3);
            doc.commit();
            type("123");
            type("1234");
            manager.flushPendingUpdates();
            await vi.waitFor(() => expect(push).toHaveBeenCalledOnce());
            expect(
                push.mock.calls[0][0].ops
                    .flatMap((op) => op.ranges)
                    .map((r) => [r.start, r.end])
                    .sort()
            ).toEqual([
                [0, 2],
                [2, 3],
                [3, 5]
            ]);
        } finally {
            await manager.disconnect();
        }
    });
});
