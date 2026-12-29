import "fake-indexeddb/auto";
import sodium from "libsodium-wrappers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { changeRememberDuration, lockSession, startDelegation } from "@/lib/crypto/delegation";
import { createIdentity, storeIdentitySession } from "@/lib/crypto/identity";
import { base64ToPrivateKey } from "@/lib/crypto/keypair";
import { wrapKeyToBase64 } from "@/lib/crypto/keywrap";
import {
    clearSession,
    currentDelegation,
    getSession,
    rememberDuration
} from "@/lib/crypto/session";

const api = vi.hoisted(() => ({ readVault: vi.fn(), delegate: vi.fn(), revoke: vi.fn() }));
vi.mock("@/lib/trpc/client", () => ({
    createTRPCClient: () => ({
        vault: { get: { query: api.readVault } },
        session: { delegate: { mutate: api.delegate }, revoke: { mutate: api.revoke } }
    })
}));
const vaultId = crypto.randomUUID();
const expiresAt = new Date(Date.now() + 3600000).toISOString();

beforeEach(async () => {
    vi.resetAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    storeIdentitySession(await createIdentity());
    const owner = getSession();
    if (!owner) throw new Error("Missing test identity");
    const vaultKey = sodium.randombytes_buf(32);
    const encryptedVaultKey = await wrapKeyToBase64(
        vaultKey,
        owner.encPublicKey,
        base64ToPrivateKey(owner.encSecretKey)
    );
    api.readVault.mockResolvedValue({ vault: { id: vaultId }, encryptedVaultKey, keyVersion: 2 });
    api.delegate.mockImplementation(async ({ durationHours }: { durationHours: number }) => ({
        delegationId: crypto.randomUUID(),
        expiresAt: durationHours === 0 ? "infinity" : expiresAt
    }));
    await startDelegation(owner, vaultId, 2, vaultKey, () => false);
    vaultKey.fill(0);
});

afterEach(() => {
    clearSession();
    localStorage.clear();
    sessionStorage.clear();
});

describe("Changing how long to remember a vault", () => {
    it("requests the same absolute deadline on a later vault switch", async () => {
        const owner = getSession();
        if (!owner) throw new Error("Missing test identity");
        await changeRememberDuration(720);
        const first = api.delegate.mock.calls[0][0].expiresBy;
        expect(Date.parse(first)).toBeGreaterThan(Date.now() + 29 * 86400000);
        const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60000);
        try {
            await startDelegation(
                owner,
                crypto.randomUUID(),
                1,
                sodium.randombytes_buf(32),
                () => false
            );
            expect(api.delegate).toHaveBeenLastCalledWith(
                expect.objectContaining({ expiresBy: first })
            );
            expect(api.delegate).toHaveBeenCalledTimes(2);
        } finally {
            clock.mockRestore();
        }
    });

    it("skips grants when off, then replaces keys on each duration change and revokes on disable", async () => {
        expect(api.delegate).not.toHaveBeenCalled();
        await changeRememberDuration(0);
        const first = currentDelegation();
        if (!first) throw new Error("Expected a grant");
        expect(first.durationHours).toBe(0);
        expect(first.expiresAt).toBe("infinity");
        await changeRememberDuration(24);
        const second = currentDelegation();
        if (!second) throw new Error("Expected a replacement");
        expect(second.durationHours).toBe(24);
        expect(second.publicKey).not.toBe(first.publicKey);
        expect(second.encPublicKey).not.toBe(first.encPublicKey);
        expect(api.revoke).toHaveBeenCalledWith({ delegationId: first.delegationId });
        const disabling = changeRememberDuration("off");
        expect(rememberDuration(first.pubkeyHash)).toBe("off");
        await disabling;
        expect(currentDelegation()).toBeNull();
        expect(api.revoke).toHaveBeenCalledWith({ delegationId: second.delegationId });
        await changeRememberDuration(720);
        expect(currentDelegation()?.durationHours).toBe(720);
    });

    it.each(["off", "lock", "replace"])("revokes a late response after %s", async (action) => {
        const pending = Promise.withResolvers<{ delegationId: string; expiresAt: string }>();
        const lateId = crypto.randomUUID();
        api.delegate.mockReturnValueOnce(pending.promise);
        const first = changeRememberDuration(12);
        await vi.waitFor(() => expect(api.delegate).toHaveBeenCalledOnce());
        if (action === "lock") await lockSession();
        else await changeRememberDuration(action === "off" ? "off" : 168);
        pending.resolve({ delegationId: lateId, expiresAt });
        await expect(first).rejects.toThrow();
        expect(api.revoke).toHaveBeenCalledWith({ delegationId: lateId });
        expect(currentDelegation()?.durationHours).toBe(action === "replace" ? 168 : undefined);
    });

    it("preserves the active grant if the server refuses a different duration", async () => {
        await changeRememberDuration(12);
        const active = currentDelegation();
        if (!active) throw new Error("Expected a grant");
        api.delegate.mockRejectedValueOnce(new Error("Denied"));
        await expect(changeRememberDuration(0)).rejects.toThrow("Denied");
        expect(currentDelegation()).toBe(active);
        expect(rememberDuration(active.pubkeyHash)).toBe(12);
        expect(api.revoke).not.toHaveBeenCalled();
    });

    it("refuses a grant when the vault key rotated before issuance", async () => {
        api.readVault.mockResolvedValueOnce({ vault: { id: vaultId }, keyVersion: 3 });
        await expect(changeRememberDuration(24)).rejects.toThrow();
        expect(api.delegate).not.toHaveBeenCalled();
    });
});
