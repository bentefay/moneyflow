import "fake-indexeddb/auto";
import { LoroDoc } from "loro-crdt";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
    bytesToBase64,
    createEncryptedSnapshot,
    createEncryptedShallowSnapshot,
    createEncryptedUpdate,
    loadEncryptedSnapshot
} from "@/lib/crdt/snapshot";
import { SyncManager, type SyncManagerOptions } from "@/lib/sync/manager";
import {
    appendOp,
    closeDB,
    getUnpushedOps,
    loadLocalSnapshot,
    saveLocalSnapshot
} from "@/lib/sync/persistence";

vi.mock("@/lib/supabase/realtime", () => ({
    createVaultRealtimeSync: () => ({
        subscribe: vi.fn(async () => undefined),
        unsubscribe: vi.fn(async () => undefined)
    })
}));

afterEach(async () => {
    vi.restoreAllMocks();
    await closeDB();
});

async function fixture(newServerPeer = false) {
    const vaultId = crypto.randomUUID();
    const oldKey = new Uint8Array(32).fill(1);
    const currentKey = new Uint8Array(32).fill(2);
    const base = new LoroDoc();
    base.getMap("edits").set("base", 1);
    base.commit();
    const genesis = await createEncryptedUpdate(base, oldKey, 1);
    const previous = await createEncryptedShallowSnapshot(base, oldKey, 1);
    const offline = base.fork();
    const from = base.version();
    if (newServerPeer) base.setPeerId("123");
    base.getMap("edits").set("server", 2);
    base.commit();
    const latest = await createEncryptedUpdate(base, currentKey, 1, from);
    const shallow = await createEncryptedShallowSnapshot(base, currentKey, 1);
    offline.getMap("edits").set("offline", 3);
    offline.commit();
    const pending = await createEncryptedUpdate(offline, oldKey, 1, from);
    const trpc: NonNullable<SyncManagerOptions["trpc"]> = {
        sync: {
            getSnapshot: { query: vi.fn(async () => null) },
            getUpdates: {
                query: vi.fn(async () => ({ type: "ops" as const, hasGenesis: false, ops: [] }))
            },
            pushOps: { mutate: vi.fn(async () => ({ insertedIds: [] })) },
            pushSnapshot: { mutate: vi.fn(async () => ({ success: true })) }
        }
    };
    const query = vi.mocked(trpc.sync.getUpdates.query);
    const log = {
        type: "ops" as const,
        hasGenesis: true,
        ops: [latest, genesis].map(({ encryptedData }, index) => ({
            id: String(index),
            encryptedData,
            versionVector: "ignored"
        }))
    };
    const doc = new LoroDoc();
    const options = {
        vaultId,
        doc,
        vaultKey: currentKey,
        keyVersion: 2,
        previousKeys: [oldKey],
        pubkeyHash: "test-user",
        trpc
    };
    const local = async (encryptedData: string) =>
        saveLocalSnapshot({
            vault_id: vaultId,
            encrypted_data: encryptedData,
            version_vector: "ignored"
        });
    const queue = async (version = bytesToBase64(offline.version().encode())) =>
        appendOp({
            vault_id: vaultId,
            id: "unsynced",
            encrypted_data: pending.encryptedData,
            ranges: pending.ranges,
            version_vector: version,
            key_version: 1
        });
    return {
        base,
        shallow,
        previous,
        currentKey,
        options,
        vaultId,
        log,
        query,
        local,
        queue,
        pending
    };
}

describe("complete operation log recovery", () => {
    it.each(["missing", "corrupt", "trimmed"])(
        "recovers %s snapshot with an old-key offline edit before uploading",
        async (cause) => {
            const f = await fixture();
            if (cause === "corrupt") await f.local("invalid");
            if (cause === "trimmed") await f.local(f.shallow.encryptedData);
            await f.queue();
            f.query.mockResolvedValueOnce(f.log);
            const manager = new SyncManager(f.options);
            try {
                await manager.initialize();
                expect(f.query).toHaveBeenCalledWith({
                    vaultId: f.vaultId,
                    versionVector: "AA==",
                    hasUnpushed: true
                });
                expect(manager.document.isShallow()).toBe(false);
                expect(manager.document.getMap("edits").toJSON()).toEqual({
                    base: 1,
                    server: 2,
                    offline: 3
                });
                await vi.waitFor(() =>
                    expect(f.options.trpc.sync.pushOps.mutate).toHaveBeenCalledOnce()
                );
                const cached = await loadLocalSnapshot(f.vaultId);
                if (!cached) throw new Error("Missing recovered cache");
                const restored = await loadEncryptedSnapshot(
                    {
                        encryptedData: cached.encrypted_data,
                        metadata: { version: 1, versionVector: cached.version_vector, createdAt: 0 }
                    },
                    f.currentKey
                );
                expect(restored.getMap("edits").toJSON()).toEqual({
                    base: 1,
                    server: 2,
                    offline: 3
                });
                expect(f.options.trpc.sync.pushSnapshot.mutate).not.toHaveBeenCalled();
            } finally {
                await manager.disconnect();
            }
        }
    );

    it.each(["no genesis", "gap", "unreadable"])(
        "rejects %s without replacing a legacy vault or clearing pending work",
        async (cause) => {
            const f = await fixture();
            await f.local("invalid");
            await f.queue();
            f.query.mockResolvedValue({
                ...f.log,
                hasGenesis: cause !== "no genesis",
                ops:
                    cause === "gap"
                        ? f.log.ops.slice(0, 1)
                        : cause === "unreadable"
                          ? [
                                ...f.log.ops,
                                { id: "broken", encryptedData: "invalid", versionVector: "ignored" }
                            ]
                          : f.log.ops
            });
            const manager = new SyncManager(f.options);
            try {
                await expect(manager.initialize()).rejects.toThrow();
                expect(f.options.trpc.sync.pushOps.mutate).not.toHaveBeenCalled();
                expect((await loadLocalSnapshot(f.vaultId))?.encrypted_data).toBe("invalid");
                expect(await getUnpushedOps(f.vaultId)).toHaveLength(1);
                expect(f.options.doc.version().length()).toBe(0);
            } finally {
                await manager.disconnect();
            }
        }
    );

    it("can replace corrupt local cache with a healthy legacy server snapshot", async () => {
        const f = await fixture();
        const snapshot = await createEncryptedSnapshot(f.base, f.currentKey, 1);
        await f.local("invalid");
        vi.mocked(f.options.trpc.sync.getSnapshot.query).mockResolvedValue({
            encryptedData: snapshot.encryptedData,
            versionVector: snapshot.metadata.versionVector
        });
        const manager = new SyncManager(f.options);
        try {
            await manager.initialize();
            expect(manager.document.getMap("edits").toJSON()).toEqual({ base: 1, server: 2 });
            expect(f.query).not.toHaveBeenCalledWith(
                expect.objectContaining({ versionVector: "AA==", hasUnpushed: true })
            );
        } finally {
            await manager.disconnect();
        }
    });
});

describe("recovery boundaries", () => {
    it("reuses a complete bootstrap response and keeps the cache shallow", async () => {
        const f = await fixture();
        f.query.mockResolvedValueOnce(f.log);
        const manager = new SyncManager(f.options);
        try {
            await manager.initialize();
            await vi.waitFor(() => expect(manager.state).toBe("idle"));
            expect(manager.document.getMap("edits").toJSON()).toEqual({ base: 1, server: 2 });
            expect(f.query).toHaveBeenCalledTimes(2);
            expect(f.query.mock.calls[1][0].versionVector).not.toBe("AA==");
            const cached = await loadLocalSnapshot(f.vaultId);
            if (!cached) throw new Error("Missing recovered snapshot");
            const recovered = await loadEncryptedSnapshot(
                {
                    encryptedData: cached.encrypted_data,
                    metadata: { version: 1, versionVector: cached.version_vector, createdAt: 0 }
                },
                f.currentKey
            );
            expect(recovered.isShallow()).toBe(true);
        } finally {
            await manager.disconnect();
        }
    });

    it("does not expose an empty or partial vault without the legacy snapshot", async () => {
        const f = await fixture();
        f.query.mockResolvedValueOnce({ ...f.log, hasGenesis: false });
        const manager = new SyncManager(f.options);
        try {
            await expect(manager.initialize()).rejects.toThrow("complete vault history");
            expect(manager.document.version().length()).toBe(0);
            expect(await loadLocalSnapshot(f.vaultId)).toBeUndefined();
        } finally {
            await manager.disconnect();
        }
    });

    it("preserves live changes across a concurrent operation older than the shallow root", async () => {
        const f = await fixture();
        await f.local(f.shallow.encryptedData);
        const manager = new SyncManager(f.options);
        try {
            await manager.initialize();
            await vi.waitFor(() => expect(manager.state).toBe("idle"));
            manager.document.getMap("edits").set("live", 4);
            manager.document.commit();
            await manager.awaitDurableEdits();
            const concurrent = {
                id: "concurrent",
                encryptedData: f.pending.encryptedData,
                versionVector: "ignored"
            };
            f.query
                .mockResolvedValueOnce({ type: "ops", ops: [concurrent], hasGenesis: true })
                .mockResolvedValueOnce({ ...f.log, ops: [...f.log.ops, concurrent] });
            await expect(manager.forceSync()).rejects.toThrow("Reload required");
            expect(manager.state).toBe("error");
            expect(manager.document.getMap("edits").get("live")).toBe(4);
            const cached = await loadLocalSnapshot(f.vaultId);
            if (!cached) throw new Error("Missing recovered snapshot");
            const recovered = await loadEncryptedSnapshot(
                {
                    encryptedData: cached.encrypted_data,
                    metadata: { version: 1, versionVector: cached.version_vector, createdAt: 0 }
                },
                f.currentKey
            );
            expect(recovered.getMap("edits").toJSON()).toEqual({
                base: 1,
                server: 2,
                offline: 3,
                live: 4
            });
        } finally {
            await manager.disconnect();
        }
    });
});

it.each(["update", "snapshot"] as const)(
    "importing an older %s does not deepen a shallow root",
    (mode) => {
        const phone = new LoroDoc();
        const laptop = new LoroDoc();
        const tablet = new LoroDoc();
        phone.getMap("rows").set("payment", 100);
        phone.commit();
        const common = phone.oplogFrontiers();
        laptop.import(phone.export({ mode: "update" }));
        const before = laptop.version();
        phone.getMap("rows").set("other", 20);
        phone.commit();
        laptop.getMap("rows").set("payment", 120);
        laptop.commit();
        const late = laptop.export({ mode: "update", from: before });
        tablet.import(
            phone.export({ mode: "shallow-snapshot", frontiers: phone.oplogFrontiers() })
        );
        const history = phone.export({ mode });
        expect(tablet.import(history).success.size).toBe(0);
        expect(tablet.isShallow()).toBe(true);
        expect(() => tablet.import(late)).toThrow(/history was trimmed/);
        const rebuilt = new LoroDoc();
        rebuilt.import(history);
        rebuilt.import(late);
        expect(rebuilt.getMap("rows").toJSON()).toEqual({ payment: 120, other: 20 });
        const withRecentHistory = new LoroDoc();
        withRecentHistory.import(phone.export({ mode: "shallow-snapshot", frontiers: common }));
        withRecentHistory.import(late);
        expect(withRecentHistory.toJSON()).toEqual(rebuilt.toJSON());
    }
);

describe("historical snapshot recovery", () => {
    function withHistory(f: Awaited<ReturnType<typeof fixture>>, snapshots: string[]) {
        const query = vi.fn(async ({ index }: { vaultId: string; index: number }) => {
            const encryptedData = snapshots[index];
            return encryptedData ? { encryptedData, versionVector: "untrusted" } : null;
        });
        f.options.trpc.sync.getRecoverySnapshot = { query };
        return query;
    }

    it.each([false, true])(
        "checks the queued edit clock when dependencies were trimmed, stale clock %s",
        async (stale) => {
            const f = await fixture();
            f.base.getMap("edits").set("server", 4);
            f.base.commit();
            const deeper = await createEncryptedShallowSnapshot(f.base, f.currentKey, 1);
            const full = await createEncryptedUpdate(f.base, f.currentKey, 1);
            await f.local(deeper.encryptedData);
            await f.queue(stale ? deeper.metadata.versionVector : undefined);
            const history = withHistory(f, [f.previous.encryptedData]);
            f.query.mockResolvedValueOnce({
                type: "ops",
                ops: [{ ...f.log.ops[0], encryptedData: full.encryptedData }],
                hasGenesis: true
            });
            const manager = new SyncManager(f.options);
            try {
                await manager.initialize();
                expect(history).toHaveBeenCalledExactlyOnceWith({
                    vaultId: f.vaultId,
                    index: 0,
                    ...(stale ? {} : { maxVersionVector: f.previous.metadata.versionVector })
                });
                expect(manager.document.getMap("edits").toJSON()).toEqual({
                    base: 1,
                    server: 4,
                    offline: 3
                });
            } finally {
                await manager.disconnect();
            }
        }
    );

    it("stops on access denial even when a filter was used", async () => {
        const f = await fixture();
        await f.local(f.shallow.encryptedData);
        await f.queue();
        const history = withHistory(f, [f.previous.encryptedData]).mockRejectedValueOnce(
            Object.assign(new Error("Denied"), { data: { code: "FORBIDDEN" } })
        );
        const manager = new SyncManager(f.options);
        try {
            await expect(manager.initialize()).rejects.toThrow("Denied");
            expect(history).toHaveBeenCalledOnce();
            expect(f.query).not.toHaveBeenCalled();
        } finally {
            await manager.disconnect();
        }
    });

    it("propagates a failed ranked read without restarting the download", async () => {
        const f = await fixture();
        await f.local(f.shallow.encryptedData);
        await f.queue();
        const history = withHistory(f, [f.previous.encryptedData]).mockRejectedValueOnce(
            new Error("Unavailable")
        );
        const manager = new SyncManager(f.options);
        try {
            await expect(manager.initialize()).rejects.toThrow("Unavailable");
            expect(history).toHaveBeenCalledOnce();
            expect(f.query).not.toHaveBeenCalled();
        } finally {
            await manager.disconnect();
        }
    });

    it.each([0, 4])(
        "downloads each ranked candidate once before replay with %i candidates",
        async (count) => {
            const f = await fixture();
            await f.local(f.shallow.encryptedData);
            await f.queue();
            const history = withHistory(
                f,
                Array.from({ length: count }, (_, i) => `invalid-${i}`)
            );
            f.query.mockResolvedValueOnce(f.log);
            const manager = new SyncManager(f.options);
            try {
                await manager.initialize();
                expect(history.mock.calls.map(([input]) => input)).toEqual(
                    Array.from({ length: count || 1 }, (_, index) => ({
                        vaultId: f.vaultId,
                        index,
                        maxVersionVector: f.previous.metadata.versionVector
                    }))
                );
                expect(manager.document.getMap("edits").toJSON()).toEqual({
                    base: 1,
                    server: 2,
                    offline: 3
                });
            } finally {
                await manager.disconnect();
            }
        }
    );

    it("uses the first compatible key-rotated snapshot and actual vector before merging queued edits", async () => {
        const f = await fixture();
        await f.local(f.shallow.encryptedData);
        await f.queue();
        const history = withHistory(f, [
            "invalid",
            "also-invalid",
            f.shallow.encryptedData,
            f.previous.encryptedData
        ]);
        f.query
            .mockResolvedValueOnce({ type: "ops", ops: [], hasGenesis: false })
            .mockResolvedValueOnce({ type: "ops", ops: [f.log.ops[0]], hasGenesis: false });
        const manager = new SyncManager(f.options);
        try {
            await manager.initialize();
            expect(history).toHaveBeenCalledWith({
                vaultId: f.vaultId,
                index: 0,
                maxVersionVector: f.previous.metadata.versionVector
            });
            expect(history.mock.calls.map(([input]) => input.index)).toEqual([0, 1, 2, 3]);
            expect(f.query).toHaveBeenNthCalledWith(2, {
                vaultId: f.vaultId,
                versionVector: f.previous.metadata.versionVector,
                hasUnpushed: true
            });
            expect(manager.document.getMap("edits").toJSON()).toEqual({
                base: 1,
                server: 2,
                offline: 3
            });
            expect(f.query).not.toHaveBeenCalledWith(
                expect.objectContaining({ versionVector: "AA==" })
            );
            await vi.waitFor(() =>
                expect(f.options.trpc.sync.pushOps.mutate).toHaveBeenCalledOnce()
            );
        } finally {
            await manager.disconnect();
        }
    });

    it("restores a legacy vault missing its current snapshot without requesting the full log", async () => {
        const f = await fixture();
        const history = withHistory(f, [f.previous.encryptedData]);
        f.query
            .mockResolvedValueOnce({ type: "use_snapshot", snapshotVersionVector: "ignored" })
            .mockResolvedValueOnce({ type: "ops", ops: [f.log.ops[0]], hasGenesis: false });
        const manager = new SyncManager(f.options);
        try {
            await manager.initialize();
            expect(history).toHaveBeenCalledOnce();
            expect(manager.document.getMap("edits").toJSON()).toEqual({ base: 1, server: 2 });
            expect(f.query).not.toHaveBeenCalledWith(
                expect.objectContaining({ versionVector: "AA==", hasUnpushed: true })
            );
        } finally {
            await manager.disconnect();
        }
    });

    it("discards a causally incomplete candidate and bounds retries before full replay", async () => {
        const f = await fixture();
        const foreign = new LoroDoc();
        foreign.getMap("edits").set("unrelated", 1);
        foreign.commit();
        const unrelated = await createEncryptedShallowSnapshot(foreign, f.currentKey, 1);
        const history = withHistory(f, [
            unrelated.encryptedData,
            "also-invalid",
            "invalid",
            "invalid",
            f.previous.encryptedData
        ]);
        f.query
            .mockResolvedValueOnce({ type: "use_snapshot", snapshotVersionVector: "ignored" })
            .mockResolvedValueOnce({ type: "ops", ops: [f.log.ops[0]], hasGenesis: false })
            .mockResolvedValueOnce(f.log);
        const manager = new SyncManager(f.options);
        try {
            await manager.initialize();
            expect(history).toHaveBeenCalledTimes(4);
            expect(f.query).toHaveBeenNthCalledWith(3, {
                vaultId: f.vaultId,
                versionVector: "AA==",
                hasUnpushed: true
            });
            expect(manager.document.getMap("edits").toJSON()).toEqual({ base: 1, server: 2 });
            expect(manager.document.isShallow()).toBe(false);
        } finally {
            await manager.disconnect();
        }
    });

    it("retains mounted edits while caching a recovered prior snapshot for the next unlock", async () => {
        const f = await fixture(true);
        await f.local(f.shallow.encryptedData);
        const history = withHistory(f, [f.previous.encryptedData]);
        const manager = new SyncManager(f.options);
        try {
            await manager.initialize();
            await vi.waitFor(() => expect(manager.state).toBe("idle"));
            const live = manager.document;
            const concurrent = {
                id: "offline",
                encryptedData: f.pending.encryptedData,
                versionVector: "ignored"
            };
            f.query
                .mockResolvedValueOnce({ type: "ops", hasGenesis: false, ops: [concurrent] })
                .mockImplementationOnce(async () => {
                    live.getMap("edits").set("live", 4);
                    live.commit();
                    return { type: "ops", hasGenesis: false, ops: [f.log.ops[0], concurrent] };
                });
            await expect(manager.forceSync()).rejects.toThrow("Reload required");
            expect(history).toHaveBeenCalledWith({
                vaultId: f.vaultId,
                index: 0,
                maxVersionVector: f.previous.metadata.versionVector
            });
            expect(manager.document).toBe(live);
            expect(manager.state).toBe("error");
            expect(history).toHaveBeenCalledOnce();
            expect(f.query).not.toHaveBeenCalledWith(
                expect.objectContaining({ versionVector: "AA==" })
            );
            const cached = await loadLocalSnapshot(f.vaultId);
            if (!cached) throw new Error("Missing recovered snapshot");
            const recovered = await loadEncryptedSnapshot(
                {
                    encryptedData: cached.encrypted_data,
                    metadata: { version: 1, versionVector: cached.version_vector, createdAt: 0 }
                },
                f.currentKey
            );
            expect(recovered.isShallow()).toBe(true);
            expect(recovered.getMap("edits").toJSON()).toEqual({
                base: 1,
                server: 2,
                offline: 3,
                live: 4
            });
        } finally {
            await manager.disconnect();
        }
    });

    it("stops after a denied history read", async () => {
        const f = await fixture();
        const history = withHistory(f, []).mockRejectedValueOnce(new Error("Denied"));
        f.query
            .mockResolvedValueOnce({ type: "use_snapshot", snapshotVersionVector: "ignored" })
            .mockResolvedValueOnce(f.log);
        const manager = new SyncManager(f.options);
        try {
            await expect(manager.initialize()).rejects.toThrow("Denied");
            expect(history).toHaveBeenCalledOnce();
            expect(f.query).toHaveBeenCalledOnce();
        } finally {
            await manager.disconnect();
        }
    });
});
