import { cp, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { ExitCode } from "./exec";
import { exec, execCapture } from "./exec";
import { runOxfmt } from "./format";
import { repoRoot } from "./paths";

export type DatabaseLifecycle = "start" | "stop" | "reset";

const generatedTypesPath = path.join(repoRoot, "src", "lib", "supabase", "database.types.ts");

export const runDatabase = (lifecycle: DatabaseLifecycle): Promise<ExitCode> =>
    exec("supabase", [lifecycle]);

/** Regenerates the database types from the local stack, leaving the file untouched on failure. */
export const generateDatabaseTypes = async (): Promise<ExitCode> => {
    const { code, stdout } = await execCapture("supabase", [
        "gen",
        "types",
        "typescript",
        "--local"
    ]);
    if (code !== 0) return code;
    await writeFile(generatedTypesPath, stdout);
    console.log(`Wrote ${path.relative(repoRoot, generatedTypesPath)}`);
    return runOxfmt({ check: false, paths: [generatedTypesPath] });
};

const declarative = ["db", "schema", "declarative"] as const;

export const exportSchema = async (): Promise<ExitCode> => {
    const directory = await mkdtemp(path.join(tmpdir(), "moneyflow-export-"));
    console.log(`Staging local schema in ${directory}`);
    return exec("supabase", [
        ...declarative,
        "generate",
        "--local",
        "--strict-coverage",
        "--output-dir",
        directory
    ]);
};

export const generateMigration = (name: string, cwd = repoRoot): Promise<ExitCode> =>
    exec("supabase", [...declarative, "sync", "--strict-coverage", "--no-apply", "-f", name], {
        cwd
    });

/** Sync writes a migration even for a preview. Give it a private project with no local link. */
export const checkSchema = async (): Promise<ExitCode> => {
    const directory = await mkdtemp(path.join(tmpdir(), "moneyflow-check-"));
    const project = path.join(directory, "supabase");
    try {
        for (const entry of ["config.toml", "schemas", "migrations"]) {
            await cp(path.join(repoRoot, "supabase", entry), path.join(project, entry), {
                recursive: true
            });
        }
        const migrations = path.join(project, "migrations");
        const before = new Set(await readdir(migrations));
        const code = await generateMigration("schema_check", directory);
        if (code !== 0) return code;
        if ((await readdir(migrations)).some((file) => !before.has(file))) {
            console.error("Schema drift detected. Review the SQL above and run db migration NAME.");
            return 1;
        }
        return 0;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
};
