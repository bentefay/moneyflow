import sodium from "libsodium-wrappers";
import { VersionVector } from "loro-crdt";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { computePubkeyHash } from "@/lib/crypto/identity";
import { signRequest } from "@/lib/crypto/signing";
import { appRouter } from "@/server/routers/_app";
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
    rpc.mockReset().mockImplementation(async (name: string) => {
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
            sessionPubkeyHash: "b".repeat(64),
            encryptedVaultKey: wrapper
        };
        const { caller, signerHash } = await signedContext("session.delegate", input, false);
        await expect(caller.session.delegate(input)).resolves.toMatchObject({ delegationId });
        expect(rpc).toHaveBeenCalledWith("create_session_delegation", {
            p_pubkey_hash: signerHash,
            p_vault_id: vaultId,
            p_key_version: 3,
            p_session_pubkey_hash: input.sessionPubkeyHash,
            p_encrypted_vault_key: wrapper
        });
    });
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
                    vaults: { id: vaultId, created_at: null, key_version: 2, key_history: history }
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
        expect(query.eq).toHaveBeenCalledWith("pubkey_hash", principal);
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
    it("propagates delegation to the transactional snapshot guard", async () => {
        const input = { vaultId, keyVersion: 3, encryptedData: wrapper, versionVector: "e30=" };
        const { caller } = await signedContext("sync.pushSnapshot", input);
        await expect(caller.sync.pushSnapshot(input)).resolves.toEqual({ success: true });
        expect(rpc).toHaveBeenCalledWith(
            "save_vault_snapshot",
            expect.objectContaining({
                p_key_version: 3,
                p_pubkey_hash: principal,
                p_vault_id: vaultId,
                p_delegation_id: delegationId
            })
        );
    });
});

describe("scoped sync pagination", () => {
    function vector(peer: `${number}`, counter: number) {
        const version = new VersionVector(new Map([[peer, counter]]));
        try {
            return Buffer.from(version.encode()).toString("base64");
        } finally {
            version.free();
        }
    }

    function pages(
        cap: number,
        failAt?: number,
        vectors?: string[],
        genesisId: string | null = "0"
    ) {
        const rows = Array.from({ length: vectors?.length ?? 2001 }, (_, index) => ({
            id: String(index),
            encrypted_data: "e30=",
            created_at: "2026-01-01T00:00:00Z",
            author_pubkey_hash: principal,
            version_vector: vectors?.[index] ?? "e30="
        }));
        const range = vi.fn((start: number, end: number) =>
            rows.slice(start, Math.min(start + cap, end + 1))
        );
        const requested: string[][] = [];
        from.mockImplementation((table: string) => {
            let scope: string | undefined;
            let projection = "";
            let ids: string[] | undefined;
            const query = {
                select: (columns: string) => {
                    projection = columns;
                    return query;
                },
                eq: (column: string, value: string) => {
                    if (column === "vault_id") scope = value;
                    return query;
                },
                in: (column: string, values: string[]) => {
                    expect(column).toBe("id");
                    ids = values;
                    requested.push(values);
                    return query;
                },
                order: () => query,
                limit: () => query,
                single: async () => ({
                    data: { vault_id: vaultId, vaults: { genesis_op_id: genesisId } },
                    error: null
                }),
                maybeSingle: async () => ({ data: { version_vector: "snapshot" }, error: null }),
                range: async (start: number, end: number) => {
                    expect(scope).toBe(vaultId);
                    if (ids) {
                        expect(projection).toBe("id, encrypted_data");
                        const data = rows.filter((row) => ids?.includes(row.id)).reverse();
                        return {
                            data: data.slice(start, Math.min(start + cap, end + 1)),
                            count: data.length,
                            error: null
                        };
                    }
                    if (projection !== "encrypted_data")
                        expect(projection).not.toContain("encrypted_data");
                    return {
                        data: range(start, end),
                        count: start === 0 ? rows.length : null,
                        error: start === failAt ? { code: "fixture" } : null
                    };
                }
            };
            expect(["vault_memberships", "vault_ops", "vault_snapshots"]).toContain(table);
            return query;
        });
        return { range, requested };
    }

    it.each([
        ["0", true],
        ["absent", false],
        [null, false]
    ] as const)(
        "checks the initial operation marker %s against vault history",
        async (id, expected) => {
            pages(2, undefined, [vector("1", 1)], id);
            const input = { vaultId, versionVector: "AA==", hasUnpushed: true };
            const { caller } = await signedContext("sync.getUpdates", input);
            await expect(caller.sync.getUpdates(input)).resolves.toMatchObject({
                type: "ops",
                hasGenesis: expected,
                ops: [{ id: "0" }]
            });
        }
    );

    it("fetches ciphertext only for newer, concurrent, empty and malformed vectors", async () => {
        const client = vector("1", 2);
        const { requested } = pages(1000, undefined, [
            vector("1", 1),
            client,
            vector("1", 3),
            vector("2", 1),
            "AA==",
            "e30=",
            "malformed",
            client + "!"
        ]);
        const input = { vaultId, versionVector: client, hasUnpushed: false };
        const { caller } = await signedContext("sync.getUpdates", input);
        const result = await caller.sync.getUpdates(input);
        expect(result.type).toBe("ops");
        const expected = ["2", "3", "4", "5", "6", "7"];
        expect(requested).toEqual([expected]);
        if (result.type === "ops") expect(result.ops.map((op) => op.id)).toEqual(expected);
    });

    it("never substitutes a stale snapshot for a large incremental catch-up", async () => {
        const client = vector("1", 2);
        const vectors = Array.from({ length: 2001 }, (_, index) =>
            index === 2000 ? vector("2", 1) : client
        );
        const { requested } = pages(750, undefined, vectors);
        const input = { vaultId, versionVector: client, hasUnpushed: false };
        const { caller } = await signedContext("sync.getUpdates", input);
        await expect(caller.sync.getUpdates(input)).resolves.toMatchObject({
            type: "ops",
            ops: [{ id: "2000" }]
        });
        expect(requested).toEqual([["2000"]]);
    });

    it("bootstraps only fresh clients without pending edits from an existing snapshot", async () => {
        const { range } = pages(1, undefined, ["AA=="]);
        const input = { vaultId, versionVector: "AA==", hasUnpushed: false };
        const { caller } = await signedContext("sync.getUpdates", input);
        await expect(caller.sync.getUpdates(input)).resolves.toEqual({
            type: "use_snapshot",
            snapshotVersionVector: "snapshot"
        });
        expect(range).not.toHaveBeenCalled();
    });

    it("includes all operations for malformed clients or pending edits with an empty vector", async () => {
        for (const versionVector of ["malformed", "AA=="]) {
            const input = { vaultId, versionVector, hasUnpushed: versionVector === "AA==" };
            const { caller } = await signedContext("sync.getUpdates", input);
            const { requested } = pages(2, undefined, [
                vector("1", 1),
                vector("2", 3),
                vector("1", 2)
            ]);
            await expect(caller.sync.getUpdates(input)).resolves.toMatchObject({
                type: "ops",
                ops: [{ id: "0" }, { id: "1" }, { id: "2" }]
            });
            expect(requested.flat()).toEqual(["0", "1", "2"]);
        }
    });

    it("merges every operation past the PostgREST cap when local edits are pending", async () => {
        const { range, requested } = pages(1000);

        const input = { vaultId, versionVector: "e30=", hasUnpushed: true };
        const { caller } = await signedContext("sync.getUpdates", input);
        const result = await caller.sync.getUpdates(input);
        expect(result.type).toBe("ops");
        if (result.type === "ops") {
            expect(result.ops).toHaveLength(2001);
            expect(requested.every((batch) => batch.length <= 100)).toBe(true);
            expect(result.ops[2000]?.id).toBe("2000");
        }
        expect(range.mock.calls).toEqual([
            [0, 999],
            [1000, 1999],
            [2000, 2000]
        ]);
    });
    it("accumulates counts and bytes with a smaller response cap", async () => {
        const { range } = pages(750);
        const { caller } = await signedContext("sync.getSyncStatus", { vaultId });
        await expect(caller.sync.getSyncStatus({ vaultId })).resolves.toMatchObject({
            opsSinceSnapshot: 2001,
            bytesSinceSnapshot: 8004,
            pendingUpdateCount: 2001
        });
        expect(range.mock.calls).toEqual([
            [0, 999],
            [750, 1749],
            [1500, 2000]
        ]);
    });
    it("never reports partial success if a later page fails", async () => {
        pages(1000, 1000);
        const { caller } = await signedContext("sync.getSyncStatus", { vaultId });
        await expect(caller.sync.getSyncStatus({ vaultId })).rejects.toMatchObject({
            code: "INTERNAL_SERVER_ERROR"
        });
    });
});

describe("atomic vault initialization", () => {
    const input = {
        encryptedVaultKey: wrapper,
        encPublicKey: "cHVibGlj",
        genesis: {
            id: "30000000-0000-4000-8000-000000000001",
            encryptedData: "aHMwMTUtZW5jcnlwdGVkLW9w",
            versionVector: "e30="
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
            p_version_vector: input.genesis.versionVector
        });
        expect(from).not.toHaveBeenCalled();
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
    it("scopes a delegated read to one live membership and returns only ciphertext and vector", async () => {
        const input = { vaultId, index: 3 };
        const { caller } = await signedContext("sync.getRecoverySnapshot", input);
        const query = {
            select: vi.fn(() => query),
            eq: vi.fn(() => query),
            is: vi.fn(() => query),
            order: vi.fn(() => query),
            range: vi.fn(() => query),
            maybeSingle: async () => ({
                data: { encrypted_data: wrapper, version_vector: "AA==", vaults: {} },
                error: null
            })
        };
        from.mockReturnValue(query);
        await expect(caller.sync.getRecoverySnapshot(input)).resolves.toEqual({
            encryptedData: wrapper,
            versionVector: "AA=="
        });
        expect(from).toHaveBeenCalledWith("vault_snapshot_history");
        expect(query.select).toHaveBeenCalledWith(
            expect.stringContaining("vaults!inner(vault_memberships!inner(")
        );
        expect(query.eq).toHaveBeenCalledWith("vault_id", vaultId);
        expect(query.eq).toHaveBeenCalledWith("vaults.vault_memberships.pubkey_hash", principal);
        expect(query.is).toHaveBeenCalledWith("vaults.deleted_at", null);
        expect(query.order).toHaveBeenCalledWith("id", { ascending: false });
        expect(query.range).toHaveBeenCalledWith(3, 3);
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
    it("avoids sending the full log when only a prior snapshot remains", async () => {
        const input = { vaultId, versionVector: "AA==", hasUnpushed: false };
        const { caller } = await signedContext("sync.getUpdates", input);
        from.mockImplementation((table: string) => {
            const query = {
                select: () => query,
                eq: () => query,
                order: () => query,
                limit: () => query,
                single: async () => ({
                    data: { vault_id: vaultId, vaults: { genesis_op_id: "0" } },
                    error: null
                }),
                maybeSingle: async () => ({
                    data: table === "vault_snapshot_history" ? { version_vector: "prior" } : null,
                    error: null
                })
            };
            return query;
        });
        await expect(caller.sync.getUpdates(input)).resolves.toEqual({
            type: "use_snapshot",
            snapshotVersionVector: "prior"
        });
        expect(from).not.toHaveBeenCalledWith("vault_ops");
    });
});

describe("leaving a vault", () => {
    it.each([true, false])(
        "uses the verified caller and checks the atomic result %s",
        async (left) => {
            const { caller, signerHash } = await signedContext("vault.leave", { vaultId }, false);
            const query = {
                select: () => query,
                eq: () => query,
                single: async () => ({ data: { role: "member" }, error: null })
            };
            from.mockReturnValue(query);
            rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({
                data: left,
                error: null
            });
            const result = caller.vault.leave({ vaultId });
            if (left) await expect(result).resolves.toEqual({ success: true });
            else await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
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
