import sodium from "libsodium-wrappers";

import { createTRPCClient } from "@/lib/trpc/client";

import { computePubkeyHash } from "./identity";
import { base64ToPrivateKey, initCrypto, privateKeyToBase64, publicKeyToBase64 } from "./keypair";
import { wrapKeyToBase64 } from "./keywrap";
import { unwrapMembershipKey } from "./rekey";
import {
    clearSession,
    currentDelegation,
    type DelegatedSession,
    forgetDelegation,
    getSession,
    installDelegation,
    isUnexpired,
    rememberDuration,
    type RememberDuration,
    setRemember,
    type SessionData,
    unlockDeadline
} from "./session";

export async function revokeGrant(grant: DelegatedSession): Promise<void> {
    try {
        await createTRPCClient(grant).session.revoke.mutate({ delegationId: grant.delegationId });
    } catch {
        // Local cleanup must still complete when the revocation request cannot reach the server.
    }
}

interface ActiveVault {
    vaultId: string;
    keyVersion: number;
}

// A new scope supersedes outstanding issuance requests without retaining the raw vault key.
const activeVaults = new WeakMap<SessionData, ActiveVault>();

async function issueDelegation(
    owner: SessionData,
    scope: ActiveVault,
    vaultKey: Uint8Array,
    durationHours: Exclude<RememberDuration, "off">,
    cancelled: () => boolean
): Promise<DelegatedSession | null> {
    const { vaultId, keyVersion } = scope;
    await initCrypto();
    const signing = sodium.crypto_sign_keypair();
    const encryption = sodium.crypto_box_keypair();
    try {
        const encPublicKey = publicKeyToBase64(encryption.publicKey);
        const encryptedVaultKey = await wrapKeyToBase64(
            vaultKey,
            encPublicKey,
            encryption.privateKey
        );
        if (cancelled()) return null;
        const issued = await createTRPCClient(owner).session.delegate.mutate({
            vaultId,
            keyVersion,
            durationHours,
            ...(durationHours === 0
                ? {}
                : { expiresBy: new Date(unlockDeadline(durationHours)).toISOString() }),
            encryptedVaultKey,
            sessionPubkeyHash: computePubkeyHash(signing.publicKey)
        });
        return {
            ...issued,
            vaultId,
            keyVersion,
            durationHours,
            pubkeyHash: owner.pubkeyHash,
            publicKey: publicKeyToBase64(signing.publicKey),
            secretKey: privateKeyToBase64(signing.privateKey),
            encPublicKey,
            encSecretKey: privateKeyToBase64(encryption.privateKey)
        };
    } finally {
        sodium.memzero(signing.privateKey);
        sodium.memzero(encryption.privateKey);
    }
}

export async function startDelegation(
    owner: SessionData,
    vaultId: string,
    keyVersion: number,
    vaultKey: Uint8Array,
    cancelled: () => boolean
): Promise<void> {
    if (owner.delegationId || cancelled() || getSession() !== owner) return;
    const scope = { vaultId, keyVersion };
    activeVaults.set(owner, scope);
    const duration = rememberDuration(owner.pubkeyHash);
    const old = currentDelegation();
    if (
        old?.vaultId === vaultId &&
        old.keyVersion === keyVersion &&
        old.durationHours === duration &&
        isUnexpired(old.expiresAt)
    )
        return;
    forgetDelegation();
    if (old) void revokeGrant(old);
    if (duration === "off") return;

    const stale = () =>
        cancelled() ||
        getSession() !== owner ||
        activeVaults.get(owner) !== scope ||
        rememberDuration(owner.pubkeyHash) !== duration;
    const grant = await issueDelegation(owner, scope, vaultKey, duration, stale);
    if (!grant) return;
    if (stale() || !(await installDelegation(owner, grant))) void revokeGrant(grant);
}

/** Change a device preference only after obtaining authority for this exact vault and lifetime. */
export async function changeRememberDuration(duration: RememberDuration): Promise<void> {
    const owner = getSession();
    if (!owner) throw new Error("Unlock first");
    const previous = currentDelegation();
    const active = activeVaults.get(owner);
    if (duration === "off") {
        if (active) activeVaults.set(owner, { ...active });
        // The restored tab's lock handler drains edits before revoking its only signing authority.
        const cleared = setRemember("off");
        if (!owner.delegationId) {
            forgetDelegation();
            if (previous) void revokeGrant(previous);
        }
        return cleared;
    }
    if (owner.delegationId || !active) throw new Error("Unlock again to remember this vault");

    const scope = { ...active };
    activeVaults.set(owner, scope);
    const before = rememberDuration(owner.pubkeyHash);
    const stale = () => getSession() !== owner || activeVaults.get(owner) !== scope;
    const cancelled = () => stale() || rememberDuration(owner.pubkeyHash) !== before;
    const details = await createTRPCClient(owner).vault.get.query({ vaultId: scope.vaultId });
    if (
        cancelled() ||
        details.vault.id !== scope.vaultId ||
        details.keyVersion !== scope.keyVersion
    )
        throw new Error("Vault changed during unlock");
    await initCrypto();
    const secret = base64ToPrivateKey(owner.encSecretKey);
    const key = await unwrapMembershipKey(
        details.encryptedVaultKey,
        owner.encPublicKey,
        secret
    ).finally(() => sodium.memzero(secret));
    const grant = await issueDelegation(owner, scope, key, duration, cancelled).finally(() =>
        sodium.memzero(key)
    );
    if (!grant) throw new Error("Session changed");
    try {
        if (cancelled() || !(await installDelegation(owner, grant)) || cancelled())
            throw new Error("Session changed");
        await setRemember(duration);
        if (stale()) throw new Error("Session changed");
    } catch (error) {
        if (currentDelegation() === grant) forgetDelegation();
        void revokeGrant(grant);
        throw error;
    } finally {
        if (previous && currentDelegation() !== previous) void revokeGrant(previous);
    }
}

export async function lockSession(): Promise<void> {
    const grant = currentDelegation();
    clearSession();
    if (grant)
        await Promise.race([
            revokeGrant(grant),
            new Promise((resolve) => setTimeout(resolve, 1500))
        ]);
}
