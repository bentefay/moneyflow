import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { production, readManagementJson } from "../../infra/production";
import { programSecretReferences } from "../../infra/secrets";
import { execCapture } from "./exec";
import { resolveDatabaseCredentials } from "./infra";
import { migrationCliEnvironment, passwordlessPoolerUrl } from "./infraDatabase";
import { catalogDifferences } from "./infraMigrations";
const reviewedBaselineSha256 = "02d5adee6013742a1764ea9cd0495a24eb0c606e29f34b524d75cb46117a4f57";
import {
    historySchema,
    migrationCatalogQuery,
    migrationCatalogSchema,
    readMigrationQuery
} from "./infraMigrations";
import type { InfrastructureRequest } from "./infraRequest";
import resetReference from "./infraResetReference.json";
import { repoRoot } from "./paths";

// Remote reset drops these extension namespaces; a fresh Supabase project supplies them.
export const resetBaseline = (baseline: string) =>
    "CREATE SCHEMA IF NOT EXISTS extensions; CREATE SCHEMA IF NOT EXISTS graphql; CREATE SCHEMA IF NOT EXISTS vault;\n" +
    baseline;

export const verifiedResetBaseline = (baseline: string): string => {
    if (createHash("sha256").update(baseline).digest("hex") !== reviewedBaselineSha256)
        throw new Error("Baseline differs from reviewed reset artifact");
    return resetBaseline(baseline);
};
export const resetCatalogDifferences = (input: unknown): readonly string[] => {
    const actual = migrationCatalogSchema.safeParse(input);
    const expected = migrationCatalogSchema.safeParse(resetReference);
    if (!actual.success || !expected.success) return ["invalid catalog shape"];
    // Platform versions/admin defaults differ across projects; application ACLs remain exact.
    const application = (row: (typeof actual.data)[number]) =>
        row.category !== "extension" &&
        !(row.category === "default-acl" && row.identity.startsWith("supabase_admin."));
    return catalogDifferences(actual.data.filter(application), expected.data.filter(application));
};

export const resetProductionMigrations = async (
    request: InfrastructureRequest
): Promise<number> => {
    const secrets = await resolveDatabaseCredentials(request, async (resolve) => ({
        supabaseDatabasePassword: await resolve(programSecretReferences.supabaseDatabasePassword)
    }));
    if (!secrets) return 1;
    const directory = await mkdtemp(path.join(tmpdir(), "moneyflow-remote-reset-"));
    try {
        const executable = path.join(repoRoot, "node_modules/.bin/supabase");
        const version = await execCapture(executable, ["--version"], {
            captureStderr: true,
            removeVariables: [...migrationCliEnvironment("").removeVariables, "PGPASSWORD"]
        });
        if (version.code !== 0 || version.stdout.trim() !== "3.8.0")
            throw new Error("Unreviewed CLI version");
        const url = passwordlessPoolerUrl(
            await readManagementJson(
                `https://api.supabase.com/v1/projects/${production.supabaseProjectRef}/config/database/pooler`,
                secrets.supabaseAccessToken
            )
        );
        if (url == null) throw new Error("Unexpected production pooler");
        const migrations = path.join(directory, "supabase/migrations");
        await mkdir(migrations, { recursive: true });
        await writeFile(
            path.join(directory, "supabase/config.toml"),
            'project_id="moneyflow-production-reset"\n'
        );
        await writeFile(
            path.join(migrations, "20261229123055_initial_schema.sql"),
            verifiedResetBaseline(
                await readFile(
                    path.join(repoRoot, "supabase/migrations/20261229123055_initial_schema.sql"),
                    "utf8"
                )
            )
        );
        const result = await execCapture(
            executable,
            ["db", "reset", `--remote=${url}`, "--no-seed", "--yes", "--workdir", directory],
            migrationCliEnvironment(secrets.supabaseDatabasePassword)
        );
        if (result.code !== 0) throw new Error("Remote reset failed");
        const history = historySchema.safeParse(
            await readManagementJson(
                `https://api.supabase.com/v1/projects/${production.supabaseProjectRef}/database/migrations`,
                secrets.supabaseAccessToken
            )
        );
        if (
            !history.success ||
            history.data.length !== 1 ||
            history.data[0]?.version !== "20261229123055"
        )
            throw new Error("Unexpected reset history");
        const differences = resetCatalogDifferences(
            await readMigrationQuery(secrets.supabaseAccessToken, migrationCatalogQuery)
        );
        if (differences.length !== 0) {
            console.error(JSON.stringify({ resetSchemaDifferences: differences }));
            throw new Error("Reset schema verification failed");
        }
        console.log(
            JSON.stringify({
                project: production.supabaseProjectRef,
                reset: "completed",
                history: history.data,
                seeded: false
            })
        );
        return 0;
    } catch {
        console.error(
            "Production reset stopped; diagnostics withheld. Inspect hosted state before retrying."
        );
        return 1;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
};
