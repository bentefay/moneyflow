import sodium from "libsodium-wrappers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createIdentity, storeIdentitySession } from "@/lib/crypto/identity";
import { clearSession } from "@/lib/crypto/session";
import { signRequest } from "@/lib/crypto/signing";
import { proveInviteRedemption, redemptionPublicKey } from "@/lib/vault/invite-proof";
import { inviteRouter } from "@/server/routers/invite";
import {
    inviteAcceptInput,
    inviteCreateInput,
    type InviteAcceptInput
} from "@/server/schemas/invite";
import { createContext } from "@/server/trpc";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseClient: async () => ({ rpc }) }));

const invitation = {
    inviteId: "550e8400-e29b-41d4-a716-446655440011",
    vaultId: "550e8400-e29b-41d4-a716-446655440000",
    role: "member",
    invitePubkey: btoa("x".repeat(32)),
    encPublicKey: btoa("y".repeat(32)),
    encryptedVaultKey: btoa("wrapped")
} satisfies Omit<InviteAcceptInput, "proof" | "redemptionPubkey">;

async function accept(input: InviteAcceptInput) {
    const body = [{ path: "invite.accept", input: { json: input } }];
    const headers = await signRequest("POST", "/api/trpc", body);
    const context = await createContext({
        headers: new Headers({ ...headers }),
        path: "/api/trpc",
        method: "POST",
        body
    });
    return inviteRouter.createCaller(context).accept(input);
}

afterEach(() => {
    clearSession();
    rpc.mockReset();
});

describe("invite authorization", () => {
    it("requires a proof even when all lookup details are known", () => {
        expect(
            inviteAcceptInput.safeParse({ ...invitation, redemptionPubkey: btoa("a".repeat(32)) })
                .success
        ).toBe(false);
    });
    it("requires explicit owner confirmation", () => {
        const owner = { ...invitation, role: "owner", redemptionPubkey: btoa("a".repeat(32)) };
        expect(inviteCreateInput.safeParse(owner).success).toBe(false);
        expect(inviteCreateInput.safeParse({ ...owner, confirmOwner: true }).success).toBe(true);
    });
    it("binds redemption to the signed caller, invite, role, vault and membership envelope", async () => {
        const identity = await createIdentity();
        storeIdentitySession(identity);
        const secret = sodium.randombytes_buf(32);
        const expectedKey = await redemptionPublicKey(secret);
        const fragment = sodium.to_base64(secret, sodium.base64_variants.URLSAFE);
        const input = await proveInviteRedemption(fragment, invitation, identity.pubkeyHash);
        const consume = vi.fn(async () => ({
            data: { vault_id: invitation.vaultId, role: invitation.role },
            error: null
        }));
        rpc.mockImplementation((name: string) =>
            name === "claim_request_nonce" ? { data: true, error: null } : { maybeSingle: consume }
        );
        await expect(accept(input)).resolves.toEqual({
            vaultId: invitation.vaultId,
            role: "member"
        });
        expect(rpc).toHaveBeenCalledWith("accept_vault_invite", {
            p_vault_id: input.vaultId,
            p_invite_id: input.inviteId,
            p_role: "member",
            p_pubkey_hash: identity.pubkeyHash,
            p_invite_pubkey: input.invitePubkey,
            p_redemption_pubkey: expectedKey,
            p_enc_public_key: input.encPublicKey,
            p_encrypted_vault_key: input.encryptedVaultKey
        });
        for (const change of [
            { inviteId: invitation.vaultId },
            { vaultId: invitation.inviteId },
            { role: "owner" as const },
            { encryptedVaultKey: btoa("different") },
            { encPublicKey: btoa("other") },
            { invitePubkey: btoa("another") }
        ]) {
            await expect(accept({ ...input, ...change })).rejects.toMatchObject({
                code: "NOT_FOUND"
            });
        }
        storeIdentitySession(await createIdentity());
        await expect(accept(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
        expect(consume).toHaveBeenCalledTimes(1);
    });
});
