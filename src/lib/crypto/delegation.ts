import sodium from "libsodium-wrappers";

import { createTRPCClient } from "@/lib/trpc/client";

import { computePubkeyHash } from "./identity";
import { initCrypto, privateKeyToBase64, publicKeyToBase64 } from "./keypair";
import { wrapKeyToBase64 } from "./keywrap";
import {
    clearSession,
    currentDelegation,
    type DelegatedSession,
    forgetDelegation,
    getSession,
    installDelegation,
    type SessionData
} from "./session";

export async function revokeGrant(grant: DelegatedSession): Promise<void> {
    try {
        await createTRPCClient(grant).session.revoke.mutate({ delegationId: grant.delegationId });
    } catch {
        // Offline lock must still discard local authority. Server expiry is independent.
    }
}

export async function startDelegation(
    owner: SessionData,
    vaultId: string,
    keyVersion: number,
    vaultKey: Uint8Array,
    cancelled: () => boolean
): Promise<void> {
    if (owner.delegationId || cancelled()) return;
    const old = currentDelegation();
    if (
        old?.vaultId === vaultId &&
        old.keyVersion === keyVersion &&
        Date.parse(old.expiresAt) > Date.now()
    )
        return;
    forgetDelegation();
    if (old) void revokeGrant(old);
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
        if (cancelled() || getSession() !== owner) return;
        const issued = await createTRPCClient(owner).session.delegate.mutate({
            vaultId,
            keyVersion,
            encryptedVaultKey,
            sessionPubkeyHash: computePubkeyHash(signing.publicKey)
        });
        const grant = {
            ...issued,
            vaultId,
            keyVersion,
            pubkeyHash: owner.pubkeyHash,
            publicKey: publicKeyToBase64(signing.publicKey),
            secretKey: privateKeyToBase64(signing.privateKey),
            encPublicKey,
            encSecretKey: privateKeyToBase64(encryption.privateKey)
        };
        if (cancelled() || !installDelegation(owner, grant)) void revokeGrant(grant);
    } finally {
        sodium.memzero(signing.privateKey);
        sodium.memzero(encryption.privateKey);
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
