import { afterEach, describe, expect, it, vi } from "vitest";

import { administrationTokenReference, programSecretReferences } from "../../infra/secrets";
import {
    resolveDatabaseCredentials,
    resolveDeploymentInspection,
    resolveInfraSecrets
} from "../lib/infra";
import { resetProductionMigrations } from "../lib/infraMigrationReset";
import { inspectMigrations } from "../lib/infraMigrations";
import { createInfrastructureRequest } from "../lib/infraRequest";

const resolve = vi.hoisted(() => vi.fn(async (reference: string) => "synthetic-" + reference));
vi.mock("@1password/sdk", () => ({
    createClient: async () => ({ secrets: { resolve } })
}));
vi.mock("../lib/infraRequest", async (original) => ({
    ...(await original<typeof import("../lib/infraRequest")>()),
    obtainInfrastructureToken: async () => ({ kind: "entered", secret: "synthetic" })
}));

const request = (command: string) => {
    const result = createInfrastructureRequest([command], {});
    if (result.kind !== "ready") throw new Error("Invalid test request");
    return result.request;
};

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resolve.mockClear();
});

describe("database administration credential isolation", () => {
    it("keeps the administration credential out of Pulumi", async () => {
        const result = await resolveInfraSecrets(request("preview"));
        expect(result.kind).toBe("resolved");
        expect(resolve).toHaveBeenCalledWith(
            "op://MoneyTag/MoneyTag Supabase for Pulumi/credential"
        );
        expect(resolve).not.toHaveBeenCalledWith(administrationTokenReference);
    });
    it("does not need the database password for migration inspection", async () => {
        const result = await resolveDatabaseCredentials(
            request("inspect-migrations"),
            async () => ({})
        );
        expect(result?.supabaseAccessToken).toBe("synthetic-" + administrationTokenReference);
        expect(resolve.mock.calls).toEqual([[administrationTokenReference]]);
    });
    it("uses only the administration and Vercel tokens for release inspection", async () => {
        await resolveDeploymentInspection(request("inspect-release"));
        expect(resolve.mock.calls).toEqual([
            [administrationTokenReference],
            [programSecretReferences.vercelApiToken]
        ]);
    });
    it.each([inspectMigrations, resetProductionMigrations])(
        "stops before provider access for a placeholder in %s",
        async (operation) => {
            const fetch = vi.fn();
            vi.stubGlobal("fetch", fetch);
            vi.spyOn(console, "error").mockImplementation(() => {});
            resolve.mockResolvedValueOnce("PLACEHOLDER_REPLACE_BEFORE_USE");
            const status = await operation(
                request(operation === inspectMigrations ? "inspect-migrations" : "reset-migrations")
            );
            expect(status).toBe(1);
            expect(resolve.mock.calls).toEqual([[administrationTokenReference]]);
            expect(fetch).not.toHaveBeenCalled();
        }
    );
});
