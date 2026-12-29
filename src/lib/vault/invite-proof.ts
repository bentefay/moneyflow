import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import sodium from "libsodium-wrappers";

import { initCrypto } from "@/lib/crypto/keypair";
import type { InviteAcceptInput } from "@/server/schemas/invite";

const proofDomain = "moneyflow-v1-invite-redemption";
type Redemption = Omit<InviteAcceptInput, "proof" | "redemptionPubkey">;

/** Use a fixed order on both sides. The server supplies the verified caller hash. */
export function invitationStatement(input: Redemption, pubkeyHash: string): string {
    return JSON.stringify([
        proofDomain,
        input.inviteId,
        input.vaultId,
        input.role,
        input.invitePubkey,
        pubkeyHash,
        input.encPublicKey,
        input.encryptedVaultKey
    ]);
}

/** Separate signing material from the X25519 key used for the invitation envelope. */
function withSigningKey<Result>(
    secret: Uint8Array,
    use: (key: { publicKey: Uint8Array; privateKey: Uint8Array }) => Result
): Result {
    const seed = hkdf(sha256, secret, undefined, new TextEncoder().encode(proofDomain), 32);
    try {
        const key = sodium.crypto_sign_seed_keypair(Uint8Array.from(seed));
        try {
            return use(key);
        } finally {
            sodium.memzero(key.privateKey);
        }
    } finally {
        seed.fill(0);
    }
}

export async function redemptionPublicKey(secret: Uint8Array): Promise<string> {
    await initCrypto();
    return withSigningKey(secret, (key) =>
        sodium.to_base64(key.publicKey, sodium.base64_variants.ORIGINAL)
    );
}

export async function proveInviteRedemption(
    fragment: string,
    input: Redemption,
    pubkeyHash: string
): Promise<InviteAcceptInput> {
    await initCrypto();
    const secret = sodium.from_base64(fragment, sodium.base64_variants.URLSAFE);
    try {
        if (secret.length !== 32) throw new Error("Invalid invitation");
        return withSigningKey(secret, (key) => ({
            ...input,
            redemptionPubkey: sodium.to_base64(key.publicKey, sodium.base64_variants.ORIGINAL),
            proof: sodium.to_base64(
                sodium.crypto_sign_detached(invitationStatement(input, pubkeyHash), key.privateKey),
                sodium.base64_variants.ORIGINAL
            )
        }));
    } finally {
        sodium.memzero(secret);
    }
}
