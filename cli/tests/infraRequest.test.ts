import { afterEach, describe, expect, it, vi } from "vitest";

import { infra } from "../commands/infra";
import {
    createInfrastructureRequest,
    infrastructureRequestPrompt,
    obtainInfrastructureToken,
    summarizeInfrastructureCommand
} from "../lib/infraRequest";
import { askForSecret, escapeDialogText } from "../lib/secretPrompt";

vi.mock("../lib/secretPrompt", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../lib/secretPrompt")>()),
    askForSecret: vi.fn()
}));

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.mocked(askForSecret).mockReset();
});

const metadata = {
    requestId: "prod-config-preview-01",
    requester: "production_config",
    reason: "Preview the production configuration before applying it."
};

describe("infrastructure credential requests", () => {
    it.each([[], ["--help"], ["-h"]])(
        "shows wrapper help without requesting credentials: %j",
        async (...args) => {
            vi.spyOn(console, "log").mockImplementation(() => {});
            expect(
                await infra({
                    command: "infra",
                    args,
                    requestId: undefined,
                    requester: undefined,
                    reason: undefined
                })
            ).toBe(0);
            expect(askForSecret).not.toHaveBeenCalled();
        }
    );
    it("starts with the purpose and keeps a compact, attributable effect summary", () => {
        const result = createInfrastructureRequest(
            ["preview", "--stack", "production", "--diff"],
            metadata
        );
        expect(result.kind).toBe("ready");
        if (result.kind !== "ready") return;
        const prompt = infrastructureRequestPrompt(result.request);
        expect(prompt.title).toBe("MoneyTag Infrastructure - Read Access Request");
        expect(prompt.text.split("\n")[0]).toBe(`WHY: ${metadata.reason}`);
        expect(prompt.text).toContain("WHAT: ");
        expect(prompt.text).toContain("WHO: ");
        expect(prompt.text).toContain("TOKEN: ");
        expect(prompt.text.split("\n\n")).toHaveLength(4);
        expect(prompt.text).toContain(`Request ID: ${metadata.requestId}`);
        expect(prompt.text).toContain(metadata.requester);
        expect(prompt.text).toContain("no production changes are applied");
        expect(prompt.text).toContain("MoneyTag service-account token with read access");
        for (const omitted of [
            "Checkout:",
            "Process:",
            "caller-supplied",
            "--stack",
            "Read six credentials"
        ])
            expect(prompt.text).not.toContain(omitted);
    });

    it("labels vault writes in the request title", () => {
        const result = createInfrastructureRequest(["annotate-secrets", "supabase"], metadata);
        if (result.kind !== "ready") throw new Error("Expected a valid request");
        expect(infrastructureRequestPrompt(result.request).title).toBe(
            "MoneyTag Infrastructure - Write Access Request"
        );
    });

    it.each([
        { requestId: "bad\nID" },
        { requestId: "" },
        { requestId: "x".repeat(65) },
        { requester: "<b>root</b>" },
        { requester: "Ben\u001b[2J" },
        { reason: "Approved\nby Ben" },
        { reason: " " },
        { reason: "x".repeat(241) },
        { reason: "Preview\u202e production" },
        { reason: "Preview\n" }
    ])("rejects misleading or unbounded metadata %j", (invalid) => {
        expect(createInfrastructureRequest(["preview"], { ...metadata, ...invalid })).toEqual({
            kind: "invalid"
        });
    });

    it("generates a correlation ID for manual invocations", () => {
        const result = createInfrastructureRequest(["inspect-production"], {});
        expect(result.kind).toBe("ready");
        if (result.kind !== "ready") return;
        expect(result.request.metadata.requestId).toMatch(/^[a-f0-9-]{36}$/);
        expect(result.request.metadata.requester).toContain("not specified");
    });

    it.each([
        ["import", "Adopt existing resources into Pulumi state"],
        ["up", "can change production"],
        ["destroy", "can delete production resources"],
        ["annotate-secrets", "four nonsecret token-name labels"]
    ])("describes the effect of %s", (command, effect) => {
        const result = createInfrastructureRequest([command, "--stack", "production"], metadata);
        expect(result.kind).toBe("ready");
        if (result.kind !== "ready") return;
        expect(result.request.effect).toContain(effect);
    });

    it("prints the same request shown in the dialog and preserves cancellation", async () => {
        vi.stubEnv("OP_SERVICE_ACCOUNT_TOKEN", "");
        vi.mocked(askForSecret).mockResolvedValue({ kind: "cancelled" });
        const output = vi.spyOn(console, "error").mockImplementation(() => {});
        const result = createInfrastructureRequest(["preview"], metadata);
        if (result.kind !== "ready") throw new Error("Invalid test metadata");
        expect(await obtainInfrastructureToken(result.request)).toEqual({ kind: "cancelled" });
        const prompt = infrastructureRequestPrompt(result.request);
        expect(output).toHaveBeenCalledWith(prompt.text);
        expect(askForSecret).toHaveBeenCalledWith(prompt);
    });

    it("uses an existing token for ordinary reads without displaying it", async () => {
        const token = "test-token-never-print";
        vi.stubEnv("OP_SERVICE_ACCOUNT_TOKEN", token);
        const output = vi.spyOn(console, "error").mockImplementation(() => {});
        const result = createInfrastructureRequest(["preview"], metadata);
        if (result.kind !== "ready") throw new Error("Invalid test metadata");
        expect(await obtainInfrastructureToken(result.request)).toEqual({
            kind: "entered",
            secret: token
        });
        expect(askForSecret).not.toHaveBeenCalled();
        expect(JSON.stringify(output.mock.calls)).not.toContain(token);
    });

    it("still prompts for the write-enabled token when updating item notes", async () => {
        vi.stubEnv("OP_SERVICE_ACCOUNT_TOKEN", "read-only-test-token");
        vi.mocked(askForSecret).mockResolvedValue({ kind: "cancelled" });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const result = createInfrastructureRequest(["annotate-secrets"], metadata);
        if (result.kind !== "ready") throw new Error("Invalid test metadata");
        expect(await obtainInfrastructureToken(result.request)).toEqual({ kind: "cancelled" });
        expect(askForSecret).toHaveBeenCalledOnce();
        expect(infrastructureRequestPrompt(result.request).text).toContain("write access");
    });

    it.each([
        ["config", "set", "password", "do-not-print", "--secret"],
        ["preview", "--config", "password=do-not-print"],
        ["up", "--token=do-not-print"],
        ["import", "--file", "do-not-print"],
        ["stack", "import", "--file", "do-not-print"],
        ["do-not-print"]
    ])("does not print arbitrary command values: %j", (...args) => {
        expect(summarizeInfrastructureCommand(args)).not.toContain("do-not-print");
        expect(summarizeInfrastructureCommand(args)).toContain("omitted");
        const result = createInfrastructureRequest(args, metadata);
        if (result.kind !== "ready") throw new Error("Invalid fixture");
        expect(infrastructureRequestPrompt(result.request).text).not.toContain("do-not-print");
    });

    it("escapes Pango markup in all dialog text", () => {
        expect(escapeDialogText("<b>name</b> & checkout")).toBe(
            "&lt;b&gt;name&lt;/b&gt; &amp; checkout"
        );
    });
    it("rejects unknown annotate targets without prompting", async () => {
        expect(
            await infra({
                command: "infra",
                args: ["annotate-secrets", "unknown"],
                requestId: undefined,
                requester: undefined,
                reason: undefined
            })
        ).toBe(1);
        expect(askForSecret).not.toHaveBeenCalled();
    });
    it("describes only Supabase notes in targeted mode", () => {
        const result = createInfrastructureRequest(["annotate-secrets", "supabase"], metadata);
        if (result.kind !== "ready") throw new Error("invalid fixture");
        expect(result.request.effect).toContain("only MoneyTag Supabase for Pulumi");
        expect(result.request.vaultAccess).toBe("write-notes");
    });
});
