import sodium from "libsodium-wrappers";
import { VersionVector } from "loro-crdt";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { computePubkeyHash } from "@/lib/crypto/identity";
import { signRequest } from "@/lib/crypto/signing";
import { appRouter } from "@/server/routers/_app";
import { delegateSessionInput } from "@/server/schemas/session";
import { createContext } from "@/server/trpc";

const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseClient: async () => ({ rpc, from }) }));

const vaultId = "660e8400-e29b-41d4-a716-446655440111";
const otherVault = "660e8400-e29b-41d4-a716-446655440112";
const delegationId = "660e8400-e29b-41d4-a716-446655440113";
const principal = "a".repeat(64);
const wrapper = "d3JhcHBlZA==";
const grant = { vault_id: vaultId, pubkey_hash: principal, encrypted_vault_key: wrapper };

async function signedContext(path: string, input: unknown, delegated = true) {
    const key = sodium.crypto_sign_keypair();
    const signerHash = computePubkeyHash(key.publicKey);
    const signer = {
        publicKey: sodium.to_base64(key.publicKey, sodium.base64_variants.ORIGINAL),
        secretKey: sodium.to_base64(key.privateKey, sodium.base64_variants.ORIGINAL),
        encPublicKey: "unused",
        encSecretKey: "unused",
        pubkeyHash: signerHash
    };
    const body = [{ path, input: { json: input } }];
    const signed = await signRequest(
        "POST",
        delegated ? "/api/trpc#" + delegationId : "/api/trpc",
        body,
        signer
    );
    const headers = new Headers({ ...signed });
    if (delegated) headers.set("x-delegation-id", delegationId);
    const context = await createContext({ headers, path: "/api/trpc", method: "POST", body });
    return { context, signerHash, caller: appRouter.createCaller(context) };
}

beforeEach(() => {
    from.mockReset();
    rpc.mockReset().mockImplementation((name: string) => {
        if (name === "read_vault_memberships") return from(name);
        if (name === "resolve_session_delegation") return { data: [grant], error: null };
        if (name === "create_session_delegation")
            return {
                data: [{ delegation_id: delegationId, expires_at: "2030-01-01T00:00:00Z" }],
                error: null
            };
        if (name === "save_vault_snapshot") return { data: vaultId, error: null };
        if (name === "claim_request_nonce" || name === "revoke_session_delegation")
            return { data: true, error: null };
        throw new Error("Unexpected RPC");
    });
});

describe("signed vault delegations", () => {
    it("uses the verified principal for issuance and binds the supplied version", async () => {
        const input = {
            vaultId,
            keyVersion: 3,
            expiresBy: "2030-01-01T00:00:00Z",
            sessionPubkeyHash: "b".repeat(64),
            encryptedVaultKey: wrapper
        };
        const { caller, signerHash } = await signedContext("session.delegate", input, false);
        await expect(caller.session.delegate(input)).resolves.toMatchObject({ delegationId });
        expect(rpc).toHaveBeenCalledWith("create_session_delegation", {
            p_pubkey_hash: signerHash,
            p_vault_id: vaultId,
            p_key_version: 3,
            p_duration_hours: 12,
            p_expires_by: input.expiresBy,
            p_session_pubkey_hash: input.sessionPubkeyHash,
            p_encrypted_vault_key: wrapper
        });
    });
    it.each([0, 12, 24, 168, 720] as const)(
        "requests only the selected %i hour lifetime",
        async (durationHours) => {
            const input = {
                vaultId,
                sessionPubkeyHash: "b".repeat(64),
                encryptedVaultKey: wrapper,
                durationHours
            };
            const expiresAt = durationHours === 0 ? "infinity" : "2030-01-01T00:00:00Z";
            rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({
                data: [{ delegation_id: delegationId, expires_at: expiresAt }],
                error: null
            });
            const { caller } = await signedContext("session.delegate", input, false);
            await expect(caller.session.delegate(input)).resolves.toEqual({
                delegationId,
                expiresAt
            });
            expect(rpc).toHaveBeenCalledWith(
                "create_session_delegation",
                expect.objectContaining({ p_duration_hours: durationHours })
            );
        }
    );
    it.each([-1, 1, 12.5, 721])(
        "rejects unsupported duration %i before issuance",
        (durationHours) => {
            const input = {
                vaultId,
                sessionPubkeyHash: "b".repeat(64),
                encryptedVaultKey: wrapper,
                durationHours
            };
            expect(delegateSessionInput.safeParse(input).success).toBe(false);
        }
    );
    it("binds signed requests to the exact delegation header", async () => {
        const { context } = await signedContext("vault.get", { vaultId });
        for (const id of [undefined, otherVault]) {
            const caller = appRouter.createCaller({
                ...context,
                headers: { ...context.headers, "x-delegation-id": id }
            });
            await expect(caller.vault.get({ vaultId })).rejects.toMatchObject({
                code: "UNAUTHORIZED"
            });
        }
        expect(rpc).not.toHaveBeenCalled();
    });
    it("resolves by signer and supplies only the session wrapper and encrypted history", async () => {
        const { caller, signerHash } = await signedContext("vault.get", { vaultId });
        const history = [{ version: 2, encryptedPreviousVaultKey: wrapper }];
        const query = {
            select: () => query,
            eq: vi.fn(() => query),
            single: async () => ({
                data: {
                    role: "owner",
                    encrypted_vault_key: "identity-wrapper",
                    vault_id: vaultId,
                    vault_created_at: null,
                    key_version: 2,
                    key_history: history
                },
                error: null
            })
        };
        from.mockReturnValue(query);
        const result = await caller.vault.get({ vaultId });
        expect(result).toMatchObject({
            encryptedVaultKey: wrapper,
            keyVersion: 2,
            keyHistory: history
        });
        expect(JSON.stringify(result)).not.toContain("identity-wrapper");
        expect(rpc).toHaveBeenCalledWith("read_vault_memberships", {
            p_pubkey_hash: principal,
            p_vault_id: vaultId,
            p_delegation_id: delegationId
        });
        expect(rpc).toHaveBeenCalledWith("resolve_session_delegation", {
            p_delegation_id: delegationId,
            p_session_pubkey_hash: signerHash
        });
    });
    it("rejects a different vault before accessing any roster", async () => {
        const input = { vaultId: otherVault };
        const { caller } = await signedContext("membership.list", input);
        await expect(caller.membership.list(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(from).not.toHaveBeenCalled();
    });
    it("does not promote a delegated signer to owner authority", async () => {
        const { caller } = await signedContext("vault.delete", { vaultId });
        await expect(caller.vault.delete({ vaultId })).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(from).not.toHaveBeenCalled();
    });
    it("denies issuance by a delegated signer", async () => {
        const input = { vaultId, sessionPubkeyHash: "b".repeat(64), encryptedVaultKey: wrapper };
        const { caller } = await signedContext("session.delegate", input);
        await expect(caller.session.delegate(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
    it("limits self-revocation to the current grant", async () => {
        const { caller } = await signedContext("session.revoke", { delegationId });
        await expect(caller.session.revoke({ delegationId })).resolves.toEqual({ revoked: true });
        const other = await signedContext("session.revoke", { delegationId: otherVault });
        await expect(
            other.caller.session.revoke({ delegationId: otherVault })
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
    it("denies a previously removed or expired session", async () => {
        const { caller } = await signedContext("vault.list", null);
        rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({
            data: [],
            error: null
        });
        await expect(caller.vault.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
        expect(from).not.toHaveBeenCalled();
    });
    it.each(["e30=", "AA=="])(
        "rejects empty or invalid snapshot clock %s",
        async (versionVector) => {
            const input = { vaultId, keyVersion: 3, encryptedData: wrapper, versionVector };
            const { caller } = await signedContext("sync.pushSnapshot", input);
            await expect(caller.sync.pushSnapshot(input)).rejects.toMatchObject({
                code: "BAD_REQUEST"
            });
            expect(rpc).not.toHaveBeenCalledWith("save_vault_snapshot", expect.anything());
        }
    );
    it("propagates delegation to the transactional snapshot guard", async () => {
        const input = {
            vaultId,
            keyVersion: 3,
            encryptedData: wrapper,
            versionVector: vector("18446744073709551614", 7)
        };
        const { caller } = await signedContext("sync.pushSnapshot", input);
        await expect(caller.sync.pushSnapshot(input)).resolves.toEqual({ success: true });
        expect(rpc).toHaveBeenCalledWith(
            "save_vault_snapshot",
            expect.objectContaining({
                p_clock: { "18446744073709551614": 7 },
                p_key_version: 3,
                p_pubkey_hash: principal,
                p_vault_id: vaultId,
                p_delegation_id: delegationId
            })
        );
    });
});

const syncScope = { p_vault_id: vaultId, p_pubkey_hash: principal, p_delegation_id: delegationId };

interface SyncArgs {
    p_index: number;
    p_include_data: boolean;
    p_clock: Record<string, number>;
    p_after_id?: string;
    p_after_created_at?: string;
    p_limit: number;
}

function mockSyncReads(
    snapshot: (args: SyncArgs) => unknown,
    operations?: (args: SyncArgs) => unknown
) {
    const auth = rpc.getMockImplementation();
    rpc.mockImplementation((name: string, args: SyncArgs) => {
        if (name === "read_vault_memberships") {
            expect(args).toMatchObject(syncScope);
            return {
                select: () => ({
                    single: async () => ({ data: { vault_id: vaultId }, error: null })
                })
            };
        }
        if (name === "read_sync_snapshot") {
            expect(args).toMatchObject(syncScope);
            return { maybeSingle: async () => ({ data: snapshot(args), error: null }) };
        }
        if (name === "read_missing_ops" && operations) {
            expect(args).toMatchObject(syncScope);
            return operations(args);
        }
        if (name === "read_sync_totals") {
            expect(args).toEqual(syncScope);
            return {
                single: async () => ({ data: { op_count: 2001, byte_count: 8004 }, error: null })
            };
        }
        return auth?.(name, args);
    });
}

function vector(peer: `${number}`, counter: number) {
    const version = new VersionVector(new Map([[peer, counter]]));
    try {
        return Buffer.from(version.encode()).toString("base64");
    } finally {
        version.free();
    }
}

function page(start: number, length: number, total: number, genesis = true) {
    return {
        data: Array.from({ length }, (_, i) => ({
            id: String(start + i),
            encrypted_data: wrapper,
            created_at: "2026-01-01T00:00:00Z",
            author_pubkey_hash: principal,
            version_vector: "AA==",
            total_count: start === 0 ? total : null,
            has_more: start + i + 1 < total,
            has_genesis: genesis
        })),
        error: null
    };
}

describe("indexed sync pagination", () => {
    const input = { vaultId, versionVector: vector("18446744073709551614", 7), hasUnpushed: false };
    it("sends one clock preserving unsigned 64-bit peer IDs even on a no-op catch-up", async () => {
        const read = vi.fn(() => page(0, 0, 0));
        mockSyncReads(() => null, read);
        const { caller } = await signedContext("sync.getUpdates", input);
        await expect(caller.sync.getUpdates(input)).resolves.toMatchObject({
            type: "ops",
            ops: []
        });
        expect(read).toHaveBeenCalledExactlyOnceWith({
            ...syncScope,
            p_clock: { "18446744073709551614": 7 },
            p_limit: 1000
        });
        expect(rpc).not.toHaveBeenCalledWith("read_sync_snapshot", expect.anything());
    });
    it("returns the selected ciphertext without reading a second page of metadata", async () => {
        const read = vi.fn(() => page(0, 1, 1));
        mockSyncReads(() => null, read);
        const { caller } = await signedContext("sync.getUpdates", input);
        await expect(caller.sync.getUpdates(input)).resolves.toMatchObject({
            type: "ops",
            ops: [{ id: "0", encryptedData: wrapper }]
        });
        expect(read).toHaveBeenCalledTimes(1);
    });
    it.each([true, false])(
        "reports the verified genesis marker %s on complete replay",
        async (hasGenesis) => {
            const replay = { vaultId, versionVector: "AA==", hasUnpushed: true };
            mockSyncReads(
                () => null,
                () => page(0, 1, 1, hasGenesis)
            );
            const { caller } = await signedContext("sync.getUpdates", replay);
            await expect(caller.sync.getUpdates(replay)).resolves.toMatchObject({
                type: "ops",
                hasGenesis,
                ops: [{ id: "0" }]
            });
        }
    );
    it("checks for a snapshot before loading a fresh document", async () => {
        const fresh = { vaultId, versionVector: "AA==", hasUnpushed: false };
        mockSyncReads(() => ({ version_vector: "snapshot" }));
        const { caller } = await signedContext("sync.getUpdates", fresh);
        await expect(caller.sync.getUpdates(fresh)).resolves.toEqual({
            type: "use_snapshot",
            snapshotVersionVector: "snapshot"
        });
        expect(rpc).not.toHaveBeenCalledWith("read_missing_ops", expect.anything());
    });
    it.each(["AA==", "malformed", "e30="])(
        "uses an empty clock for %s and respects a smaller gateway cap",
        async (versionVector) => {
            const pending = { vaultId, versionVector, hasUnpushed: true };
            const read = vi.fn(({ p_clock, p_after_id, p_limit }: SyncArgs) => {
                expect(p_clock).toEqual({});
                const start = p_after_id === undefined ? 0 : Number(p_after_id) + 1;
                return page(start, Math.min(750, p_limit, 2001 - start), 2001);
            });
            mockSyncReads(() => null, read);
            const { caller } = await signedContext("sync.getUpdates", pending);
            const result = await caller.sync.getUpdates(pending);
            if (result.type !== "ops") throw new Error("Expected replay");
            expect(result.ops).toHaveLength(2001);
            expect(result.ops.at(-1)?.id).toBe("2000");
            expect(read.mock.calls.map(([args]) => args.p_after_id)).toEqual([
                undefined,
                "749",
                "1499"
            ]);
        }
    );
    it.each(["FORBIDDEN", "INTERNAL_SERVER_ERROR"])(
        "fails closed on a revoked or missing page with %s",
        async (code) => {
            mockSyncReads(
                () => null,
                ({ p_after_id }) =>
                    p_after_id === undefined
                        ? page(0, 1, 2)
                        : code === "FORBIDDEN"
                          ? { error: { code: "42501" }, data: null }
                          : page(1, 0, 2)
            );
            const { caller } = await signedContext("sync.getUpdates", input);
            await expect(caller.sync.getUpdates(input)).rejects.toMatchObject({ code });
        }
    );
    it("keeps paging when a concurrent append pushes an older match beyond the first count", async () => {
        const first = vi
            .fn()
            .mockReturnValueOnce(page(0, 1, 2))
            .mockReturnValueOnce(page(1, 1, 3))
            .mockReturnValue(page(2, 1, 3));
        mockSyncReads(() => null, first);
        const { caller } = await signedContext("sync.getUpdates", input);
        await expect(caller.sync.getUpdates(input)).resolves.toMatchObject({
            ops: [{ id: "0" }, { id: "1" }, { id: "2" }]
        });
    });
    it("forwards signed update ranges with the encrypted operation", async () => {
        const op = {
            id: otherVault,
            versionVector: vector("2", 8),
            encryptedData: wrapper,
            ranges: [{ peerId: "2", start: 3, end: 8 }]
        };
        const input = { vaultId, ops: [op] };
        const { caller } = await signedContext("sync.pushOps", input);
        const auth = rpc.getMockImplementation();
        rpc.mockImplementation((name: string, args: unknown) =>
            name === "append_vault_ops" ? { data: [otherVault], error: null } : auth?.(name, args)
        );
        mockSyncReads(() => null);
        await expect(caller.sync.pushOps(input)).resolves.toEqual({ insertedIds: [otherVault] });
        expect(rpc).toHaveBeenCalledWith(
            "append_vault_ops",
            expect.objectContaining({
                p_author_pubkey_hash: principal,
                p_delegation_id: delegationId,
                p_vault_id: vaultId,
                p_ops: [
                    {
                        id: otherVault,
                        version_vector: op.versionVector,
                        encrypted_data: wrapper,
                        ranges: op.ranges
                    }
                ]
            })
        );
    });
    it("requests totals without fetching individual clocks", async () => {
        mockSyncReads(() => null);
        const { caller } = await signedContext("sync.getSyncStatus", { vaultId });
        await expect(caller.sync.getSyncStatus({ vaultId })).resolves.toMatchObject({
            opsSinceSnapshot: 2001,
            bytesSinceSnapshot: 8004
        });
        expect(rpc).not.toHaveBeenCalledWith("read_missing_ops", expect.anything());
    });
});

describe("atomic vault initialization", () => {
    const input = {
        encryptedVaultKey: wrapper,
        encPublicKey: "cHVibGlj",
        genesis: {
            id: "30000000-0000-4000-8000-000000000001",
            encryptedData: "aHMwMTUtZW5jcnlwdGVkLW9w",
            versionVector: vector("1", 3),
            ranges: [{ peerId: "1", start: 0, end: 3 }]
        }
    };
    it("binds the owner and the genesis operation to one privileged transaction", async () => {
        const { caller, signerHash } = await signedContext("vault.create", input, false);
        rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({
            data: vaultId,
            error: null
        });
        await expect(caller.vault.create(input)).resolves.toEqual({ vaultId });
        expect(rpc).toHaveBeenCalledTimes(2);
        expect(rpc).toHaveBeenLastCalledWith("create_vault_with_genesis", {
            p_owner_pubkey_hash: signerHash,
            p_encrypted_vault_key: input.encryptedVaultKey,
            p_enc_public_key: input.encPublicKey,
            p_operation_id: input.genesis.id,
            p_encrypted_data: input.genesis.encryptedData,
            p_version_vector: input.genesis.versionVector,
            p_ranges: input.genesis.ranges
        });
        expect(from).not.toHaveBeenCalled();
    });
    it.each(
        [
            [],
            [{ peerId: "01", start: 0, end: 1 }],
            [{ peerId: "1", start: 0, end: 4 }],
            [{ peerId: "2", start: 0, end: 1 }],
            [{ peerId: "18446744073709551616", start: 0, end: 1 }],
            [{ peerId: "1", start: -1, end: 1 }],
            [{ peerId: "1", start: 1, end: 1 }],
            [
                { peerId: "1", start: 0, end: 1 },
                { peerId: "1", start: 1, end: 2 }
            ]
        ].map((ranges) => ({ ranges }))
    )("rejects invalid operation ranges %#", async ({ ranges }) => {
        const malformed = { ...input, genesis: { ...input.genesis, ranges } };
        const { caller } = await signedContext("vault.create", malformed, false);
        await expect(caller.vault.create(malformed)).rejects.toMatchObject({ code: "BAD_REQUEST" });
        expect(rpc).toHaveBeenCalledTimes(1);
    });
    it("rejects malformed initial data before creating the vault", async () => {
        const malformed = { ...input, genesis: { ...input.genesis, encryptedData: "!" } };
        const { caller } = await signedContext("vault.create", malformed, false);
        await expect(caller.vault.create(malformed)).rejects.toMatchObject({ code: "BAD_REQUEST" });
        expect(rpc).toHaveBeenCalledTimes(1);
    });
    it("denies creation from a scoped session", async () => {
        const { caller } = await signedContext("vault.create", input);
        await expect(caller.vault.create(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(rpc).not.toHaveBeenCalledWith("create_vault_with_genesis", expect.anything());
    });
});

describe("vault recovery snapshots", () => {
    it("passes a recovery ceiling without losing 64-bit peer IDs", async () => {
        const input = { vaultId, index: 0, maxVersionVector: vector("18446744073709551614", 42) };
        const { caller } = await signedContext("sync.getRecoverySnapshot", input);
        mockSyncReads(() => null);
        await expect(caller.sync.getRecoverySnapshot(input)).resolves.toBeNull();
        expect(rpc).toHaveBeenCalledWith("read_sync_snapshot", {
            ...syncScope,
            p_index: 0,
            p_include_data: true,
            p_max_clock: { "18446744073709551614": 42 }
        });
    });
    it("scopes a delegated read to one live membership and returns only ciphertext and vector", async () => {
        const input = { vaultId, index: 3 };
        const { caller } = await signedContext("sync.getRecoverySnapshot", input);
        mockSyncReads(() => ({ encrypted_data: wrapper, version_vector: "AA==" }));
        await expect(caller.sync.getRecoverySnapshot(input)).resolves.toEqual({
            encryptedData: wrapper,
            versionVector: "AA=="
        });
        expect(rpc).toHaveBeenCalledWith("read_sync_snapshot", {
            ...syncScope,
            p_index: 3,
            p_include_data: true
        });
        expect(from).not.toHaveBeenCalled();
    });
    it("scopes the current ciphertext to the verified delegation", async () => {
        const { caller } = await signedContext("sync.getSnapshot", { vaultId });
        mockSyncReads(() => ({ encrypted_data: wrapper, version_vector: "AA==" }));
        await expect(caller.sync.getSnapshot({ vaultId })).resolves.toMatchObject({
            encryptedData: wrapper
        });
        expect(rpc).toHaveBeenCalledWith("read_sync_snapshot", {
            ...syncScope,
            p_index: -1,
            p_include_data: true
        });
        expect(from).not.toHaveBeenCalled();
    });
    it.each([
        { vaultId: otherVault, index: 0 },
        { vaultId, index: -1 },
        { vaultId, index: 4 },
        { vaultId, index: 0.5 }
    ])("rejects another vault or out-of-range history index before reading", async (input) => {
        const { caller } = await signedContext("sync.getRecoverySnapshot", input);
        await expect(caller.sync.getRecoverySnapshot(input)).rejects.toThrow();
        expect(from).not.toHaveBeenCalled();
    });
    it("bootstraps from the newest retained snapshot without reading the log", async () => {
        const input = { vaultId, versionVector: "AA==", hasUnpushed: false };
        const { caller } = await signedContext("sync.getUpdates", input);
        mockSyncReads(({ p_index, p_include_data }) => {
            expect(p_include_data).toBe(false);
            expect(p_index).toBe(-1);
            return { version_vector: "prior" };
        });
        await expect(caller.sync.getUpdates(input)).resolves.toEqual({
            type: "use_snapshot",
            snapshotVersionVector: "prior"
        });
        expect(rpc).not.toHaveBeenCalledWith("read_missing_ops", expect.anything());
    });
});

describe("leaving a vault", () => {
    it.each([true, false])(
        "uses the verified caller and checks the atomic result %s",
        async (left) => {
            const { caller, signerHash } = await signedContext("vault.leave", { vaultId }, false);
            rpc.mockResolvedValueOnce({ data: true, error: null })
                .mockReturnValueOnce({
                    select: () => ({
                        single: async () => ({ data: { role: "member" }, error: null })
                    })
                })
                .mockResolvedValueOnce({ data: left, error: null });
            const result = caller.vault.leave({ vaultId });
            if (left) await expect(result).resolves.toEqual({ success: true });
            else await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
            expect(rpc).toHaveBeenCalledWith("read_vault_memberships", {
                p_pubkey_hash: signerHash,
                p_vault_id: vaultId,
                p_delegation_id: undefined
            });
            expect(rpc).toHaveBeenCalledWith("leave_vault", {
                p_vault_id: vaultId,
                p_pubkey_hash: signerHash
            });
        }
    );
    it("denies delegated leave before reading the roster", async () => {
        const { caller } = await signedContext("vault.leave", { vaultId });
        await expect(caller.vault.leave({ vaultId })).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(from).not.toHaveBeenCalled();
    });
});
