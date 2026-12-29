import { LoroDoc } from "loro-crdt";
import { Mirror } from "loro-mirror";
import { afterEach, expect, it, vi } from "vitest";

import { DEFAULT_ACCOUNT_ID, DEFAULT_PERSON_ID } from "@/lib/crdt/defaults";
import { vaultSchema } from "@/lib/crdt/schema";
import { decryptUpdate, loadEncryptedSnapshot } from "@/lib/crdt/snapshot";
import { createIdentity, storeIdentitySession } from "@/lib/crypto/identity";
import { clearSession } from "@/lib/crypto/session";
import { ensureDefaultVault, type VaultApiMethods } from "@/lib/vault/ensure-default";

afterEach(() => {
    clearSession();
    vi.restoreAllMocks();
});

it.each([false, true])(
    "replays the seeded vault from one operation when snapshot write failure is %s",
    async (fail) => {
        const owner = await createIdentity();
        storeIdentitySession(owner);
        const vaultId = crypto.randomUUID();
        const createVault = vi.fn<VaultApiMethods["createVault"]>().mockResolvedValue({ vaultId });
        const saveSnapshot = vi.fn<VaultApiMethods["saveSnapshot"]>();
        if (fail) saveSnapshot.mockRejectedValue(new Error("Unavailable cache"));
        else saveSnapshot.mockResolvedValue({ snapshotId: crypto.randomUUID() });
        const result = await ensureDefaultVault({
            api: { listVaults: async () => ({ vaults: [] }), createVault, saveSnapshot },
            initialize(state) {
                state.preferences.name = "Seeded scenario";
            }
        });
        expect(createVault).toHaveBeenCalledOnce();
        expect(result.vaultId).toBe(vaultId);
        const { genesis } = createVault.mock.calls[0][0];
        const key = result.vaultKey;
        if (!key) throw new Error("No vault key");
        const replay = new LoroDoc();
        const status = replay.import(await decryptUpdate(genesis, key));
        expect(status.pending?.size ?? 0).toBe(0);
        expect(replay.isShallow()).toBe(false);
        expect(genesis).not.toHaveProperty("versionVector");
        expect(genesis.ranges).toEqual(
            Array.from(replay.version().toJSON(), ([peerId, end]) => ({ peerId, start: 0, end }))
        );
        expect(replay.toJSON()).toMatchObject({
            preferences: { name: "Seeded scenario" },
            accounts: { [DEFAULT_ACCOUNT_ID]: { name: "Default" } },
            people: { [DEFAULT_PERSON_ID]: { linkedUserId: owner.pubkeyHash } }
        });
        if (!fail) {
            const cache = saveSnapshot.mock.calls[0][0];
            const snapshot = await loadEncryptedSnapshot(
                {
                    encryptedData: cache.encryptedData,
                    metadata: {
                        version: cache.version,
                        versionVector: cache.versionVector,
                        createdAt: 0
                    }
                },
                key
            );
            expect(snapshot.isShallow()).toBe(true);
            const state = (doc: LoroDoc) =>
                new Mirror({ doc, schema: vaultSchema, validateUpdates: true }).getState();
            expect(state(snapshot)).toEqual(state(replay));
        }
    }
);
