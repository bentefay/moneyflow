import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { exec } from "../lib/exec";
import { repoRoot } from "../lib/paths";
import { checkSchema, exportSchema, generateMigration } from "../lib/supabase";

vi.mock("../lib/exec", () => ({ exec: vi.fn() }));

describe("declarative schema", () => {
    it("exports only from local into a separate review directory", async () => {
        vi.mocked(exec).mockImplementationOnce(async (tool, args) => {
            const directory = args.at(-1);
            if (!directory || !path.basename(directory).startsWith("moneyflow-export-")) {
                throw new Error("Missing temporary export directory");
            }
            try {
                expect(tool).toBe("supabase");
                expect(args).toEqual([
                    "db",
                    "schema",
                    "declarative",
                    "generate",
                    "--local",
                    "--strict-coverage",
                    "--output-dir",
                    directory
                ]);
                return 0;
            } finally {
                await rm(directory, { recursive: true });
            }
        });
        expect(await exportSchema()).toBe(0);
    });

    it("generates without applying and propagates sync failure", async () => {
        vi.mocked(exec).mockResolvedValueOnce(2);
        expect(await generateMigration("add_note")).toBe(2);
        expect(exec).toHaveBeenLastCalledWith(
            "supabase",
            [
                "db",
                "schema",
                "declarative",
                "sync",
                "--strict-coverage",
                "--no-apply",
                "-f",
                "add_note"
            ],
            { cwd: repoRoot }
        );
    });

    it.each([
        { drift: false, exit: 0, expected: 0 },
        { drift: true, exit: 0, expected: 1 },
        { drift: false, exit: 2, expected: 2 }
    ])(
        "checks a disposable copy and cleans up on $expected with drift=$drift",
        async ({ drift, exit, expected }) => {
            vi.mocked(exec).mockImplementationOnce(async (_tool, _args, options) => {
                const directory = options?.cwd;
                if (!directory || directory === repoRoot)
                    throw new Error("Expected a private project");
                const project = path.join(directory, "supabase");
                expect(
                    existsSync(
                        path.join(project, "schemas", "public", "tables", "vault_updates.sql")
                    )
                ).toBe(true);
                expect(
                    existsSync(
                        path.join(project, "migrations", "20261229123055_initial_schema.sql")
                    )
                ).toBe(true);
                if (drift)
                    await writeFile(
                        path.join(project, "migrations", "20260101000000_schema_check.sql"),
                        ""
                    );
                return exit;
            });
            expect(await checkSchema()).toBe(expected);
            const directory = vi.mocked(exec).mock.lastCall?.[2]?.cwd;
            expect(directory && existsSync(directory)).toBe(false);
        }
    );
});
