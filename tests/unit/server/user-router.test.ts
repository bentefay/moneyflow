import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    verifyRequest: vi.fn(),
    createSupabaseClient: vi.fn(),
    rpc: vi.fn(),
    single: vi.fn()
}));

vi.mock("@/lib/crypto/signing", () => ({
    isSignedTRPCOperationList: () => true,
    verifyRequest: mocks.verifyRequest
}));

vi.mock("@/lib/supabase/server", () => ({
    createSupabaseClient: mocks.createSupabaseClient
}));

import { userRouter } from "@/server/routers/user";
import { userGetOrCreateInput, userRegisterInput } from "@/server/schemas/user";
import type { TRPCContext } from "@/server/trpc";

const verifiedHash = "a".repeat(64);
const otherHash = "b".repeat(64);

function createContext(authenticated: boolean): TRPCContext {
    return {
        pubkeyHash: null,
        publicKey: authenticated ? "verified-public-key" : null,
        headers: authenticated
            ? {
                  "x-pubkey": "verified-public-key",
                  "x-timestamp": "1740000000000",
                  "x-nonce": "verified-nonce",
                  "x-signature": "verified-signature"
              }
            : {},
        req: {
            method: "POST",
            path: "/api/trpc",
            body: [{ path: "user.register", input: {} }]
        }
    };
}

beforeEach(() => {
    vi.clearAllMocks();

    mocks.createSupabaseClient.mockResolvedValue({ rpc: mocks.rpc });
    mocks.rpc.mockImplementation((name: string) =>
        name === "claim_request_nonce"
            ? Promise.resolve({ data: true, error: null })
            : { single: mocks.single }
    );
    mocks.single.mockResolvedValue({
        data: { is_new: true, updated_at: "2026-07-20T00:00:00.000Z" },
        error: null
    });
    mocks.verifyRequest.mockResolvedValue({
        verified: true,
        pubkeyHash: verifiedHash,
        nonce: "verified-nonce",
        requestTimestampMs: 1740000000000
    });
});

describe("user router verified identity boundary", () => {
    it("exposes only registration and normalized membership procedures", () => {
        expect(Object.keys(userRouter._def.procedures).sort()).toEqual([
            "getOrCreate",
            "myVaults",
            "register"
        ]);
    });

    it("rejects anonymous registration before service-role access", async () => {
        await expect(
            userRouter.createCaller(createContext(false)).register({})
        ).rejects.toMatchObject({
            code: "UNAUTHORIZED"
        });
        expect(mocks.createSupabaseClient).not.toHaveBeenCalled();
    });

    it("registers only the identity derived by verified middleware", async () => {
        await expect(userRouter.createCaller(createContext(true)).register({})).resolves.toEqual({
            success: true,
            isNew: true
        });

        expect(mocks.rpc).toHaveBeenCalledWith("register_user_identity", {
            p_pubkey_hash: verifiedHash
        });
    });

    it("rejects attempts to claim a different hash at the input boundary", () => {
        const claimedInput = { pubkeyHash: otherHash };

        expect(userRegisterInput.safeParse(claimedInput).success).toBe(false);
        expect(userGetOrCreateInput.safeParse(claimedInput).success).toBe(false);
    });

    it("gets existing registration metadata only for the verified identity", async () => {
        mocks.single.mockResolvedValue({
            data: { is_new: false, updated_at: "2026-07-20T00:00:00.000Z" },
            error: null
        });

        await expect(userRouter.createCaller(createContext(true)).getOrCreate({})).resolves.toEqual(
            {
                isNew: false,
                updatedAt: "2026-07-20T00:00:00.000Z"
            }
        );
        expect(mocks.rpc).toHaveBeenCalledWith("register_user_identity", {
            p_pubkey_hash: verifiedHash
        });
        expect(mocks.rpc).not.toHaveBeenCalledWith("register_user_identity", {
            p_pubkey_hash: otherHash
        });
    });

    it("creates a missing identity without a generic state payload", async () => {
        await expect(userRouter.createCaller(createContext(true)).getOrCreate({})).resolves.toEqual(
            {
                isNew: true,
                updatedAt: "2026-07-20T00:00:00.000Z"
            }
        );

        expect(mocks.rpc).toHaveBeenCalledWith("register_user_identity", {
            p_pubkey_hash: verifiedHash
        });
    });

    it("fails closed without logging the identity when registration returns invalid metadata", async () => {
        mocks.single.mockResolvedValue({
            data: { is_new: true, updated_at: otherHash },
            error: null
        });
        const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
        try {
            await expect(
                userRouter.createCaller(createContext(true)).getOrCreate({})
            ).rejects.toMatchObject({
                code: "INTERNAL_SERVER_ERROR",
                message: "Database operation failed"
            });
            expect(log.mock.calls).toEqual([["[user.register] Database operation failed"]]);
        } finally {
            log.mockRestore();
        }
    });
});
