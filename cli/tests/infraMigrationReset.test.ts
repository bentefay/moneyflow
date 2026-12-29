import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { verifiedResetBaseline, resetCatalogDifferences } from "../lib/infraMigrationReset";
import reference from "../lib/infraResetReference.json";
import { repoRoot } from "../lib/paths";

describe("reviewed production reset", () => {
    it("accepts only reviewed baseline bytes", async () => {
        const baseline = await readFile(
            path.join(repoRoot, "supabase/migrations/20261229123055_initial_schema.sql"),
            "utf8"
        );
        expect(verifiedResetBaseline(baseline)).toContain(baseline);
        expect(() => verifiedResetBaseline(baseline + "\n")).toThrow();
    });
    it("accepts the catalog from the disposable fresh install", () => {
        expect(resetCatalogDifferences(reference)).toEqual([]);
    });
    it.each(["policy", "publication", "function", "table", "realtime-acl"])(
        "rejects absent %s metadata",
        (category) => {
            expect(
                resetCatalogDifferences(reference.filter((row) => row.category !== category)).length
            ).toBeGreaterThan(0);
        }
    );
    it("rejects malformed metadata", () => {
        expect(resetCatalogDifferences({})).not.toEqual([]);
    });
});
