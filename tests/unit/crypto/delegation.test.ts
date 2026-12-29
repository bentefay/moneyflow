import "fake-indexeddb/auto";
import { deleteDB } from "idb";
import sodium from "libsodium-wrappers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { startDelegation } from "@/lib/crypto/delegation";
import { createIdentity, storeIdentitySession } from "@/lib/crypto/identity";
import { base64ToPrivateKey } from "@/lib/crypto/keypair";
import { unwrapKeyFromBase64 } from "@/lib/crypto/keywrap";
import {
    clearSession,
    currentDelegation,
    getSession,
    idleKey,
    preferenceKey,
    restoreSession,
    installDelegation,
    LOCK_KEY,
    setRemember
} from "@/lib/crypto/session";

const api = vi.hoisted(() => ({ delegate: vi.fn(), revoke: vi.fn() }));
vi.mock("@/lib/trpc/client", () => ({
    createTRPCClient: () => ({
        session: { delegate: { mutate: api.delegate }, revoke: { mutate: api.revoke } }
    })
}));
const vaultId = "afb6d78d-6141-46df-8c0d-579e87593d2b";
const delegationId = "c756585f-1210-4233-977d-25fdacf987cf";

beforeEach(async () => {
    vi.clearAllMocks();
    clearSession();
    localStorage.clear();
    const owner = await createIdentity();
    storeIdentitySession(owner);
    localStorage.setItem(preferenceKey(owner.pubkeyHash), "12");
    api.delegate.mockResolvedValue({
        delegationId,
        expiresAt: new Date(Date.now() + 60000).toISOString()
    });
});

async function issue() {
    const owner = getSession();
    if (!owner) throw new Error("Missing owner");
    const vaultKey = sodium.randombytes_buf(32);
    await startDelegation(owner, vaultId, 1, vaultKey, () => false);
    const grant = currentDelegation();
    if (!grant) throw new Error("Missing delegation");
    return { owner, vaultKey, grant };
}

async function simulateReload() {
    const copy = Object.entries(localStorage);
    clearSession();
    for (const [key, value] of copy) localStorage.setItem(key, value);
    await restoreSession();
}

describe("Remembered delegation", () => {
    it("keeps permanent keys in memory and restores only the vault session", async () => {
        const { owner, vaultKey, grant } = await issue();
        expect(sessionStorage.length).toBe(0);

        const stored = JSON.stringify(localStorage);
        expect(
            [
                owner.secretKey,
                owner.encSecretKey,
                grant.encSecretKey,
                grant.secretKey,
                sodium.to_base64(vaultKey)
            ].some((value) => stored.includes(value))
        ).toBe(false);
        await simulateReload();
        expect(getSession()?.delegationId).toBe(delegationId);
        const unwrapped = await unwrapKeyFromBase64(
            api.delegate.mock.calls[0][0].encryptedVaultKey,
            grant.encPublicKey,
            base64ToPrivateKey(grant.encSecretKey)
        );
        expect(sodium.memcmp(unwrapped, vaultKey)).toBe(true);
        await setRemember("off");
        expect(localStorage.getItem("moneyflow_session")).toBeNull();
        expect(getSession()?.delegationId).toBe(delegationId);
        await simulateReload();
        expect(getSession()).toBeNull();
    });
    it("rejects an identity envelope even when marked as delegated", async () => {
        const { owner, grant } = await issue();
        expect(await installDelegation(owner, { ...grant, encPublicKey: owner.encPublicKey })).toBe(
            false
        );
    });
    it.each(["expired", "lock", "idle", "foreign shape"])(
        "discards %s sessions",
        async (reason) => {
            const { grant } = await issue();

            if (reason === "expired") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
            if (reason === "lock") localStorage.setItem(LOCK_KEY, "other-tab");
            if (reason === "idle") {
                localStorage.setItem(idleKey(grant.pubkeyHash), "5");
                localStorage.setItem("moneyflow_last_activity", String(Date.now() - 301000));
            }
            if (reason === "foreign shape")
                localStorage.setItem(
                    "moneyflow_session",
                    JSON.stringify({ ...grant, unexpected: true })
                );
            await simulateReload();
            vi.restoreAllMocks();
            expect(getSession() === null).toBe(true);
            expect(localStorage.getItem("moneyflow_session")).toBeNull();
        }
    );
    it("cannot restore localStorage without the original browser key", async () => {
        await issue();
        await deleteDB("moneyflow-device-keys");
        await simulateReload();
        expect(getSession()).toBeNull();
        expect(localStorage.getItem("moneyflow_session")).toBeNull();
    });
    it("does not undo an opt-out during encryption", async () => {
        const { grant } = await issue();
        const saving = setRemember(12);
        localStorage.removeItem(preferenceKey(grant.pubkeyHash));
        localStorage.removeItem("moneyflow_session");
        await expect(saving).rejects.toThrow();
        expect(localStorage.getItem("moneyflow_session")).toBeNull();
        expect(localStorage.getItem(preferenceKey(grant.pubkeyHash))).toBeNull();
    });
    it("cannot save a late grant after another tab locks", async () => {
        const { owner, grant } = await issue();

        localStorage.setItem(LOCK_KEY, "new-generation");
        expect(await installDelegation(owner, grant)).toBe(false);
        await expect(setRemember(12)).rejects.toThrow();
        await simulateReload();
        expect(getSession()).toBeNull();
    });
    it("does not restore a grant issued while locking", async () => {
        const owner = getSession();
        if (!owner) throw new Error("Missing owner");
        api.delegate.mockImplementationOnce(() => {
            clearSession();
            return { delegationId, expiresAt: new Date(Date.now() + 60000).toISOString() };
        });
        await startDelegation(owner, vaultId, 1, sodium.randombytes_buf(32), () => false);
        expect(getSession()).toBeNull();
        expect(api.revoke).toHaveBeenCalledWith({ delegationId });
    });
});
