import { describe, expect, it } from "vitest";

import { production } from "../../infra/production";
import { execCapture } from "../lib/exec";
import { migrationCliEnvironment, passwordlessPoolerUrl } from "../lib/infraDatabase";

const pooler = (connection_string: string) => [{ database_type: "PRIMARY", connection_string }];

describe("migration CLI credential boundary", () => {
    it("rebuilds the validated pooler URL without password, API options or fragment", () => {
        const url = passwordlessPoolerUrl(
            pooler(
                `postgresql://postgres.${production.supabaseProjectRef}:private-password@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres?options=private-data#private-fragment`
            )
        );
        expect(url).toBe(
            `postgresql://postgres.${production.supabaseProjectRef}@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres?sslmode=require&connect_timeout=15`
        );
        expect(url).not.toContain("private");
    });
    it.each([
        "https://example.com/postgres",
        "postgres://postgres.other-project@aws-0-ap-southeast-2.pooler.supabase.com/postgres",
        `postgres://postgres.${production.supabaseProjectRef}@evil.example/postgres`,
        `postgres://postgres.${production.supabaseProjectRef}@aws-0-ap-southeast-2.pooler.supabase.com/other`,
        "not a URL"
    ])("refuses untrusted pooler targets", (url) => {
        expect(passwordlessPoolerUrl(pooler(url))).toBeUndefined();
    });
    it("passes only the database password explicitly and removes inherited credential overrides", () => {
        const options = migrationCliEnvironment("synthetic-password");
        expect(options.env.PGPASSWORD).toBe("synthetic-password");
        expect(options.captureStderr).toBe(true);
        expect(options.removeVariables).toContain("OP_SERVICE_ACCOUNT_TOKEN");
        expect(options.removeVariables).toContain("SUPABASE_ACCESS_TOKEN");
        for (const name of [
            "GITHUB_TOKEN",
            "VERCEL_API_TOKEN",
            "PULUMI_ACCESS_TOKEN",
            "PULUMI_CONFIG_PASSPHRASE"
        ]) {
            expect(options.removeVariables).toContain(name);
        }
    });
    it("captures diagnostic stderr without mixing it into stdout", async () => {
        const result = await execCapture(
            process.execPath,
            [
                "-e",
                "process.stdout.write('safe');process.stderr.write('synthetic-private');process.exitCode=3"
            ],
            { captureStderr: true }
        );
        expect(result).toEqual({ code: 3, stdout: "safe", stderr: "synthetic-private" });
    });
    it("preserves default stderr inheritance and stdout capture", async () => {
        const result = await execCapture(process.execPath, ["-e", "process.stdout.write('safe')"]);
        expect(result).toEqual({ code: 0, stdout: "safe", stderr: "" });
    });
});
