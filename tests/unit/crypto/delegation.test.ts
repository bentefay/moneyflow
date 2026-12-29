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
    storeIdentitySession(await createIdentity());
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

function simulateReload() {
    const copy = Object.entries(sessionStorage);
    clearSession();
    for (const [key, value] of copy) sessionStorage.setItem(key, value);
}

describe("Remembered delegation", () => {
    it("keeps permanent keys in memory and restores only the vault session", async () => {
        const { owner, vaultKey, grant } = await issue();
        expect(sessionStorage.length).toBe(0);
        setRemember(true);
        const stored = JSON.stringify(sessionStorage);
        expect(
            [owner.secretKey, owner.encSecretKey, sodium.to_base64(vaultKey)].some((value) =>
                stored.includes(value)
            )
        ).toBe(false);
        simulateReload();
        expect(getSession()?.delegationId).toBe(delegationId);
        const unwrapped = await unwrapKeyFromBase64(
            api.delegate.mock.calls[0][0].encryptedVaultKey,
            grant.encPublicKey,
            base64ToPrivateKey(grant.encSecretKey)
        );
        expect(sodium.memcmp(unwrapped, vaultKey)).toBe(true);
        setRemember(false);
        expect(sessionStorage.length).toBe(0);
        expect(getSession()?.delegationId).toBe(delegationId);
        simulateReload();
        expect(getSession()).toBeNull();
    });
    it("rejects an identity envelope even when marked as delegated", async () => {
        const { owner, grant } = await issue();
        expect(installDelegation(owner, { ...grant, encPublicKey: owner.encPublicKey })).toBe(
            false
        );
    });
    it.each(["expired", "lock", "idle", "foreign shape"])(
        "discards %s sessions",
        async (reason) => {
            const { grant } = await issue();
            setRemember(true);
            if (reason === "expired")
                sessionStorage.setItem(
                    "moneyflow_session",
                    JSON.stringify({ ...grant, expiresAt: new Date(0).toISOString() })
                );
            if (reason === "lock") localStorage.setItem(LOCK_KEY, "other-tab");
            if (reason === "idle") {
                localStorage.setItem(idleKey(grant.pubkeyHash), "5");
                sessionStorage.setItem("moneyflow_last_activity", String(Date.now() - 301000));
            }
            if (reason === "foreign shape")
                sessionStorage.setItem(
                    "moneyflow_session",
                    JSON.stringify({ ...grant, unexpected: true })
                );
            simulateReload();
            expect(getSession() === null).toBe(true);
            expect(sessionStorage.length).toBe(0);
        }
    );
    it("cannot save a late grant after another tab locks", async () => {
        const { owner, grant } = await issue();
        setRemember(true);
        localStorage.setItem(LOCK_KEY, "new-generation");
        expect(installDelegation(owner, grant)).toBe(false);
        expect(() => setRemember(true)).toThrow();
        simulateReload();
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
