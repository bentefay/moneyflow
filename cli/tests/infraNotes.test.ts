import type { Item } from "@1password/sdk";
import { ItemCategory } from "@1password/sdk";
import { describe, expect, it } from "vitest";

import { appendInfrastructureNotes, sameItemExceptNotesAndRevision } from "../lib/infraNotes";

describe("infrastructure notes", () => {
    it("preserves existing notes verbatim and is safe to retry", () => {
        const original = "Existing rotation instructions.\n\n";
        const updated = appendInfrastructureNotes(original, "Access and usage.");
        expect(updated.startsWith(original)).toBe(true);
        expect(appendInfrastructureNotes(updated, "Access and usage.")).toBe(updated);
    });

    const item: Item = {
        id: "item",
        vaultId: "vault",
        title: "Example",
        category: ItemCategory.Password,
        fields: [],
        sections: [],
        notes: "original",
        tags: [],
        websites: [],
        version: 1,
        files: [],
        createdAt: new Date(0),
        updatedAt: new Date(0)
    };

    it("permits only notes and revision metadata changes", () => {
        expect(
            sameItemExceptNotesAndRevision(item, {
                ...item,
                notes: "updated",
                version: 2,
                updatedAt: new Date(1)
            })
        ).toBe(true);
        expect(sameItemExceptNotesAndRevision(item, { ...item, title: "changed" })).toBe(false);
        expect(sameItemExceptNotesAndRevision(item, { ...item, tags: ["changed"] })).toBe(false);
        expect(sameItemExceptNotesAndRevision(item, { ...item, vaultId: "another" })).toBe(false);
    });
});
