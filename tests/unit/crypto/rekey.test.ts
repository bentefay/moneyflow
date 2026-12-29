import sodium from "libsodium-wrappers";
import { describe, expect, it } from "vitest";

import { generateVaultKey } from "@/lib/crypto/encryption";
import { publicKeyToBase64 } from "@/lib/crypto/keypair";
import { wrapKeyToBase64 } from "@/lib/crypto/keywrap";
import { prepareMemberRemoval, unwrapKeyHistory, unwrapMembershipKey } from "@/lib/crypto/rekey";

function member(pubkeyHash: string) {
    const pair = sodium.crypto_box_keypair();
    const encPublicKey = publicKeyToBase64(pair.publicKey);
    return {
        entry: { pubkeyHash, encPublicKey },
        open: (encryptedVaultKey: string) =>
            unwrapMembershipKey(encryptedVaultKey, encPublicKey, pair.privateKey),
        wrap: (key: Uint8Array) => wrapKeyToBase64(key, encPublicKey, pair.privateKey)
    };
}

describe("vault member removal", () => {
    it("supports self-wrapped enrollment, sealed rotations and the complete prior key chain", async () => {
        const owner = member("owner");
        const retained = member("retained");
        const removed = member("removed");
        const key = await generateVaultKey();
        expect(await owner.open(await owner.wrap(key))).toEqual(key);
        const rotation = await prepareMemberRemoval(
            [owner.entry, removed.entry, retained.entry],
            "removed",
            owner.entry,
            key
        );
        expect(rotation.memberKeys.map((entry) => entry.pubkeyHash)).toEqual(["owner", "retained"]);
        const secondKey = await owner.open(rotation.memberKeys[0].encryptedVaultKey);
        expect(secondKey).not.toEqual(key);
        expect(await retained.open(rotation.memberKeys[1].encryptedVaultKey)).toEqual(secondKey);
        await expect(removed.open(rotation.memberKeys[0].encryptedVaultKey)).rejects.toThrow();
        const next = await prepareMemberRemoval(
            [owner.entry, retained.entry],
            "retained",
            owner.entry,
            secondKey
        );
        const thirdKey = await owner.open(next.memberKeys[0].encryptedVaultKey);
        const history = [
            { version: 3, encryptedPreviousVaultKey: next.encryptedPreviousVaultKey },
            { version: 2, encryptedPreviousVaultKey: rotation.encryptedPreviousVaultKey }
        ];
        expect(await unwrapKeyHistory(thirdKey, 3, history)).toEqual([secondKey, key]);
        await expect(unwrapKeyHistory(thirdKey, 3, history.slice(0, 1))).rejects.toThrow();
        await expect(unwrapKeyHistory(thirdKey, 3, history.toReversed())).rejects.toThrow();
        await expect(unwrapKeyHistory(secondKey, 3, history)).rejects.toThrow();
    });

    it("refuses missing recipients, absent targets and self-removal", async () => {
        const owner = member("owner");
        const target = member("target");
        const key = await generateVaultKey();
        const roster = [owner.entry, target.entry];
        await expect(
            prepareMemberRemoval(
                [...roster, { pubkeyHash: "missing", encPublicKey: null }],
                "target",
                owner.entry,
                key
            )
        ).rejects.toThrow();
        await expect(prepareMemberRemoval(roster, "other", owner.entry, key)).rejects.toThrow();
        await expect(prepareMemberRemoval(roster, "owner", owner.entry, key)).rejects.toThrow();
    });
});
