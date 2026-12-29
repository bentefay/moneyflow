/**
 * Integration tests for `invite.getByPubkey` (HS-011).
 *
 * This is the server half of the redemption fix: the recipient can only unwrap
 * the REAL vault key if the server returns the owner's X25519 public key (the
 * authenticated `crypto_box` sender). These tests drive the real router logic
 * against a mocked Supabase client and assert:
 *   - the owner's `enc_public_key` is resolved from `vault_memberships` and
 *     returned as `senderEncPublicKey`,
 *   - the invite is rejected (NOT_FOUND) when it is missing, expired, or the
 *     owner's membership/sender key cannot be resolved,
 *   - an unrecognised persisted role is a boundary error, not a silent cast.
 *
 * No real secret material is used: keys are synthetic public base64 strings.
 */

import { Temporal } from "temporal-polyfill";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    createSupabaseClient: vi.fn()
}));

vi.mock("@/lib/supabase/server", () => ({
    createSupabaseClient: mocks.createSupabaseClient
}));

import { inviteRouter } from "@/server/routers/invite";
import type { TRPCContext } from "@/server/trpc";

function respond(response: { data: unknown; error: unknown }) {
    mocks.createSupabaseClient.mockResolvedValue({
        rpc: (name: string, args: unknown) => {
            expect(name).toBe("lookup_vault_invite");
            expect(args).toEqual({ p_invite_pubkey: INVITE_PUBKEY });
            return { maybeSingle: async () => response };
        }
    });
}

const publicContext: TRPCContext = {
    pubkeyHash: null,
    publicKey: null,
    headers: {},
    req: { method: "POST", path: "/api/trpc" }
};

const INVITE_PUBKEY = btoa("invite-ephemeral-public-key-3232");
const OWNER_SENDER_KEY = btoa("owner-x25519-public-key-32-bytes");
const WRAPPED_VAULT_KEY = btoa("wrapped-vault-key-ciphertext-blob");
const INVITE_ID = "550e8400-e29b-41d4-a716-446655440000";
const VAULT_ID = "660e8400-e29b-41d4-a716-446655440111";

function futureExpiry(): string {
    return Temporal.Now.instant().add({ hours: 24 }).toString();
}

function pastExpiry(): string {
    return Temporal.Now.instant().subtract({ hours: 1 }).toString();
}

function inviteRow(overrides: Record<string, unknown> = {}) {
    return {
        data: {
            id: INVITE_ID,
            vault_id: VAULT_ID,
            encrypted_vault_key: WRAPPED_VAULT_KEY,
            role: "member",
            expires_at: futureExpiry(),
            sender_key: OWNER_SENDER_KEY,
            ...overrides
        },
        error: null
    };
}

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("invite.getByPubkey", () => {
    it("returns the owner sender key resolved from vault_memberships", async () => {
        respond(inviteRow());

        const result = await inviteRouter
            .createCaller(publicContext)
            .getByPubkey({ invitePubkey: INVITE_PUBKEY });

        expect(result.senderEncPublicKey).toBe(OWNER_SENDER_KEY);
        expect(result.encryptedVaultKey).toBe(WRAPPED_VAULT_KEY);
        expect(result.vaultId).toBe(VAULT_ID);
        expect(result.role).toBe("member");
    });

    it("rejects when the invite pubkey does not exist", async () => {
        respond({ data: null, error: { code: "PGRST116" } });

        await expect(
            inviteRouter.createCaller(publicContext).getByPubkey({ invitePubkey: INVITE_PUBKEY })
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("rejects when the owner membership (sender key) cannot be resolved", async () => {
        // Without the owner's enc_public_key the envelope cannot be authenticated,
        // so redemption must not proceed with a partial result.
        respond({ data: null, error: null });

        await expect(
            inviteRouter.createCaller(publicContext).getByPubkey({ invitePubkey: INVITE_PUBKEY })
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("rejects when the owner membership has a null sender key", async () => {
        respond(inviteRow({ sender_key: null }));

        await expect(
            inviteRouter.createCaller(publicContext).getByPubkey({ invitePubkey: INVITE_PUBKEY })
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("rejects an expired invite", async () => {
        respond(inviteRow({ expires_at: pastExpiry() }));

        await expect(
            inviteRouter.createCaller(publicContext).getByPubkey({ invitePubkey: INVITE_PUBKEY })
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("treats an unrecognised persisted role as a boundary error, not a cast", async () => {
        respond(inviteRow({ role: "superuser" }));

        await expect(
            inviteRouter.createCaller(publicContext).getByPubkey({ invitePubkey: INVITE_PUBKEY })
        ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    });
});
