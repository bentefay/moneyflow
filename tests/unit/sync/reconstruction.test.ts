import "fake-indexeddb/auto";
import { LoroDoc } from "loro-crdt";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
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

async function fixture() {
    const vaultId = crypto.randomUUID();
    const oldKey = new Uint8Array(32).fill(1);
    const currentKey = new Uint8Array(32).fill(2);
    const base = new LoroDoc();
    base.getMap("edits").set("base", 1);
    base.commit();
    const genesis = await createEncryptedUpdate(base, oldKey, 1);
    const offline = base.fork();
    const from = base.version();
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
    const queue = async () =>
        appendOp({
            vault_id: vaultId,
            id: "unsynced",
            encrypted_data: pending.encryptedData,
            version_vector: "unsynced",
            key_version: 1
        });
    return { base, shallow, currentKey, options, vaultId, log, query, local, queue, pending };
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
