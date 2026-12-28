import { afterEach, describe, expect, it, vi } from "vitest";

import {
    canReadLegacyCounts,
    legacyCountsSchema,
    migrationCatalogSchema,
    readMigrationQuery
} from "../lib/infraMigrations";
import { createInfrastructureRequest } from "../lib/infraRequest";

afterEach(() => vi.unstubAllGlobals());

describe("migration inspection", () => {
    it("uses the read-only endpoint and refuses credential redirects", async () => {
        const request = vi.fn().mockResolvedValue(Response.json([]));
        vi.stubGlobal("fetch", request);
        await expect(readMigrationQuery("private-token", "SELECT 1")).resolves.toEqual([]);
        expect(request).toHaveBeenCalledWith(
            expect.stringMatching(/\/database\/query\/read-only$/),
            expect.objectContaining({
                method: "POST",
                redirect: "error",
                body: '{"query":"SELECT 1"}'
            })
        );
    });
    it.each([new Response("private-data", { status: 403 }), new Response("private-data")])(
        "withholds failed response bodies",
        async (response) => {
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
            await expect(readMigrationQuery("private-token", "SELECT 1")).rejects.not.toThrow(
                "private-data"
            );
        }
    );
    it("strips unexpected fields and rejects rows in place of counts", () => {
        const catalog = migrationCatalogSchema.safeParse([
            {
                category: "table",
                identity: "vaults",
                fingerprint: "a".repeat(32),
                encrypted_data: "private"
            }
        ]);
        expect(catalog.success).toBe(true);
        expect(JSON.stringify(catalog)).not.toContain("private");
        expect(legacyCountsSchema.safeParse([{ identities: "private-data" }]).success).toBe(false);
    });
    it("requires every005 table and the legacy column before issuing counts", () => {
        const tables = [
            "user_data",
            "vaults",
            "vault_memberships",
            "vault_invites",
            "vault_ops",
            "vault_updates",
            "vault_snapshots"
        ];
        const parsed = migrationCatalogSchema.safeParse([
            ...tables.map((identity) => ({ category: "table", identity, fingerprint: null })),
            { category: "column", identity: "user_data.encrypted_data", fingerprint: null }
        ]);
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        expect(canReadLegacyCounts(parsed.data)).toBe(true);
        for (const missing of parsed.data) {
            expect(canReadLegacyCounts(parsed.data.filter((row) => row !== missing))).toBe(false);
        }
    });
    it("identifies inspection as read-only in the credential request", () => {
        const result = createInfrastructureRequest(["inspect-migrations"], {});
        expect(result.kind).toBe("ready");
        if (result.kind !== "ready") return;
        expect(result.request.command).toBe("run infra inspect-migrations");
        expect(result.request.effect).toContain("no production changes");
        expect(result.request.vaultAccess).toBe("read");
    });
});
