/** Key rotation preserves old ciphertext by wrapping each prior key with its successor. */
import sodium from "libsodium-wrappers";

import {
    decrypt,
    decryptFromStorage,
    encrypt,
    encryptForStorage,
    generateVaultKey,
    KEY_BYTES
} from "./encryption";
import { initCrypto } from "./keypair";
import { sealKeyToBase64, unsealKeyFromBase64, unwrapKeyFromBase64 } from "./keywrap";

/** Existing self-wrapped keys and rotated sealed boxes have distinct fixed lengths. */
export async function unwrapMembershipKey(
    encryptedVaultKey: string,
    encPublicKey: string,
    encSecretKey: Uint8Array
): Promise<Uint8Array> {
    await initCrypto();
    const length = sodium.from_base64(encryptedVaultKey, sodium.base64_variants.ORIGINAL).length;
    if (length === KEY_BYTES + sodium.crypto_box_SEALBYTES) {
        return unsealKeyFromBase64(encryptedVaultKey, encPublicKey, encSecretKey);
    }
    if (length !== KEY_BYTES + sodium.crypto_box_NONCEBYTES + sodium.crypto_box_MACBYTES) {
        throw new Error("Invalid vault key envelope");
    }
    return unwrapKeyFromBase64(encryptedVaultKey, encPublicKey, encSecretKey);
}

export async function unwrapKeyHistory(
    currentKey: Uint8Array,
    keyVersion: number,
    history: readonly { version: number; encryptedPreviousVaultKey: string }[]
): Promise<Uint8Array[]> {
    await initCrypto();
    if (keyVersion !== history.length + 1 || currentKey.length !== KEY_BYTES) {
        throw new Error("Incomplete vault key history");
    }
    const prior: Uint8Array[] = [];
    try {
        for (const entry of history) {
            if (entry.version !== keyVersion - prior.length)
                throw new Error("Unexpected vault key version");
            const key = await decryptFromStorage(
                sodium.from_base64(
                    entry.encryptedPreviousVaultKey,
                    sodium.base64_variants.ORIGINAL
                ),
                prior.at(-1) ?? currentKey
            );
            prior.push(key);
            if (key.length !== KEY_BYTES) throw new Error("Invalid historical vault key");
        }
        return prior;
    } catch (error) {
        for (const key of prior) sodium.memzero(key);
        throw error;
    }
}

export interface RemainingMember {
    pubkeyHash: string;
    encPublicKey: string; // Base64-encoded X25519 public key
}

export interface RekeyResult {
    /** New vault key (32 bytes) */
    newVaultKey: Uint8Array;
    /** New wrapped keys for each remaining member */
    memberKeys: Array<{
        pubkeyHash: string;
        encryptedVaultKey: string; // Base64-encoded wrapped key
    }>;
}

/**
 * Generates a new vault key and wraps it for all remaining members.
 *
 * Uses sealed box (crypto_box_seal) which doesn't require the sender's
 * private key - only the recipient's public key is needed.
 *
 * @param remainingMembers - Members who should receive the new key
 * @returns New vault key and wrapped keys for each member
 */
export async function rekeyVault(remainingMembers: RemainingMember[]): Promise<RekeyResult> {
    await initCrypto();

    // Generate new vault key
    const newVaultKey = await generateVaultKey();

    try {
        const memberKeys = await Promise.all(
            remainingMembers.map(async (member) => ({
                pubkeyHash: member.pubkeyHash,
                encryptedVaultKey: await sealKeyToBase64(newVaultKey, member.encPublicKey)
            }))
        );
        return { newVaultKey, memberKeys };
    } catch (error) {
        sodium.memzero(newVaultKey);
        throw error;
    }
}

/**
 * Re-encrypts a CRDT snapshot with a new vault key.
 *
 * @param encryptedSnapshot - Base64-encoded encrypted snapshot (old key)
 * @param oldVaultKey - Previous vault key (32 bytes)
 * @param newVaultKey - New vault key (32 bytes)
 * @returns Base64-encoded encrypted snapshot (new key)
 */
export async function reencryptSnapshot(
    encryptedSnapshot: string,
    oldVaultKey: Uint8Array,
    newVaultKey: Uint8Array
): Promise<string> {
    await initCrypto();

    // Decode the encrypted snapshot
    const encryptedData = sodium.from_base64(encryptedSnapshot, sodium.base64_variants.ORIGINAL);

    // The snapshot format is: nonce (24 bytes) || ciphertext
    const nonceLength = 24;
    const nonce = encryptedData.slice(0, nonceLength);
    const ciphertext = encryptedData.slice(nonceLength);

    // Decrypt with old key
    const plaintext = await decrypt(ciphertext, nonce, oldVaultKey);

    // Re-encrypt with new key
    const { ciphertext: newCiphertext, nonce: newNonce } = await encrypt(plaintext, newVaultKey);

    // Combine new nonce and ciphertext
    const result = new Uint8Array(newNonce.length + newCiphertext.length);
    result.set(newNonce);
    result.set(newCiphertext, newNonce.length);

    return sodium.to_base64(result, sodium.base64_variants.ORIGINAL);
}

/**
 * Performs a complete vault re-key operation.
 *
 * This is a convenience function that combines:
 * 1. Generate new vault key
 * 2. Wrap for all remaining members
 * 3. Re-encrypt snapshot
 *
 * @param remainingMembers - Members who should receive the new key
 * @param encryptedSnapshot - Current encrypted snapshot (optional)
 * @param oldVaultKey - Current vault key (required if snapshot provided)
 * @returns Re-key result with new key, member keys, and optionally re-encrypted snapshot
 */
export async function performCompleteRekey(
    remainingMembers: RemainingMember[],
    encryptedSnapshot?: string,
    oldVaultKey?: Uint8Array
): Promise<RekeyResult & { newEncryptedSnapshot?: string }> {
    const result = await rekeyVault(remainingMembers);

    // If snapshot and old key provided, re-encrypt
    let newEncryptedSnapshot: string | undefined;
    if (encryptedSnapshot && oldVaultKey) {
        newEncryptedSnapshot = await reencryptSnapshot(
            encryptedSnapshot,
            oldVaultKey,
            result.newVaultKey
        );
    }

    return {
        ...result,
        newEncryptedSnapshot
    };
}

/** Produce only ciphertext for the atomic owner-authorized removal. */
export async function prepareMemberRemoval(
    members: readonly { pubkeyHash: string; encPublicKey: string | null }[],
    targetHash: string,
    owner: { pubkeyHash: string; encPublicKey: string },
    currentKey: Uint8Array
) {
    if (
        targetHash === owner.pubkeyHash ||
        !members.some((member) => member.pubkeyHash === targetHash) ||
        !members.some(
            (member) =>
                member.pubkeyHash === owner.pubkeyHash && member.encPublicKey === owner.encPublicKey
        )
    ) {
        throw new Error("Membership has changed");
    }
    const remaining = members
        .filter((member) => member.pubkeyHash !== targetHash)
        .map((member) => {
            if (!member.encPublicKey) throw new Error("Missing member encryption key");
            return { pubkeyHash: member.pubkeyHash, encPublicKey: member.encPublicKey };
        });
    const { newVaultKey, memberKeys } = await rekeyVault(remaining);
    try {
        const previous = await encryptForStorage(currentKey, newVaultKey);
        return {
            memberKeys,
            encryptedPreviousVaultKey: sodium.to_base64(previous, sodium.base64_variants.ORIGINAL)
        };
    } finally {
        sodium.memzero(newVaultKey);
    }
}
