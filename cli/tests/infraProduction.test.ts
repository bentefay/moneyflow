import { afterEach, describe, expect, it, vi } from "vitest";

import {
    production,
    readManagementJson,
    readProductionJwtSecret,
    requirePublishableKey
} from "../../infra/production";
import { environmentInventorySchema } from "../lib/infraInspect";

afterEach(() => vi.unstubAllGlobals());

describe("production inspection boundaries", () => {
    it("binds production passkeys to the public MoneyFlow hostname", () => {
        const relyingParty = new URL(production.appOrigin);
        expect(relyingParty.origin).toBe("https://moneyflowvault.vercel.app");
        expect(relyingParty.hostname).toBe("moneyflowvault.vercel.app");
    });

    it("removes secret values and unknown metadata before inventory output", () => {
        const result = environmentInventorySchema.safeParse({
            token: "private-token",
            envs: [
                {
                    id: "variable-id",
                    key: "SUPABASE_SECRET_KEY",
                    target: ["production"],
                    type: "sensitive",
                    value: "private-value",
                    decrypted: true,
                    extra: { credential: "private-value" }
                }
            ]
        });
        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data).toEqual({
            envs: [
                {
                    id: "variable-id",
                    key: "SUPABASE_SECRET_KEY",
                    target: ["production"],
                    type: "sensitive"
                }
            ]
        });
        expect(JSON.stringify(result.data)).not.toContain("private-");
    });

    it("does not include an API failure body in the reported error", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response("private-value", { status: 403 }))
        );
        await expect(
            readManagementJson("https://api.supabase.com/example", "private-token")
        ).rejects.toThrow("Management API request failed with HTTP 403");
    });

    it("withholds secret-bearing malformed JSON from success-response diagnostics", async () => {
        const sentinel = "secret-value-that-must-never-reach-diagnostics";
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(sentinel, { status: 200 })));
        const result = readManagementJson("https://api.supabase.com/example", "private-token");
        await expect(result).rejects.toEqual(
            new Error("Management API response was not valid JSON")
        );
        await result.catch((error: unknown) => {
            expect(String(error)).not.toContain(sentinel);
            expect(JSON.stringify(error)).not.toContain(sentinel);
        });
    });

    it.each(["", "sb_publishable_", "sb_secret_private-value", "legacy-jwt-value"])(
        "refuses unusable or privileged credentials before publishing them to the browser",
        (value) => {
            expect(() => requirePublishableKey(value)).toThrow(
                "Supabase did not return a usable publishable key"
            );
        }
    );

    it("accepts a nonempty publishable key", () => {
        expect(requirePublishableKey("sb_publishable_synthetic-test-value")).toBe(
            "sb_publishable_synthetic-test-value"
        );
    });

    it("rejects redirect responses rather than forwarding bearer credentials", async () => {
        const fetchRequest = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
        vi.stubGlobal("fetch", fetchRequest);
        await readManagementJson("https://api.supabase.com/example", "private-token");
        expect(fetchRequest).toHaveBeenCalledWith(
            "https://api.supabase.com/example",
            expect.objectContaining({
                redirect: "error",
                headers: { Authorization: "Bearer private-token" }
            })
        );
    });

    it.each([{}, { jwt_secret: null }, { jwt_secret: "***" }])(
        "fails closed when Supabase does not return a usable JWT secret",
        async (body) => {
            vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
            await expect(readProductionJwtSecret("private-token")).rejects.toThrow(
                "Supabase did not return the production JWT secret"
            );
        }
    );

    it("returns the signing secret without copying unrelated configuration", async () => {
        const secret = "synthetic-test-signing-secret-at-least-32-characters";
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(Response.json({ jwt_secret: secret, unrelated: "ignored" }))
        );
        await expect(readProductionJwtSecret("private-token")).resolves.toBe(secret);
    });
});
