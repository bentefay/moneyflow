import type { Item } from "@1password/sdk";
import { ItemCategory } from "@1password/sdk";
import { describe, expect, it, vi } from "vitest";

import {
    appendInfrastructureNotes,
    sameItemExceptTitleNotesAndRevision,
    infrastructureNotes,
    migrateInfrastructureItems
} from "../lib/infraNotes";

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

    it("permits only title, notes and revision metadata changes", () => {
        expect(
            sameItemExceptTitleNotesAndRevision(item, {
                ...item,
                notes: "updated",
                version: 2,
                updatedAt: new Date(1)
            })
        ).toBe(true);
        expect(sameItemExceptTitleNotesAndRevision(item, { ...item, title: "changed" })).toBe(true);
        expect(sameItemExceptTitleNotesAndRevision(item, { ...item, tags: ["changed"] })).toBe(
            false
        );
        expect(sameItemExceptTitleNotesAndRevision(item, { ...item, vaultId: "another" })).toBe(
            false
        );
    });
    const fixture = () => {
        const values = new Map<string, Item>(
            infrastructureNotes.map((note, index) => [
                String(index),
                {
                    ...item,
                    id: String(index),
                    title: note.oldTitle,
                    notes: "Keep these user instructions.",
                    tags: ["preserve"]
                }
            ])
        );
        const get = vi.fn(async (_vault: string, id: string): Promise<Item> => {
            const value = values.get(id);
            if (value == null) throw new Error("missing fixture");
            return value;
        });
        const put = vi.fn(async (value: Item) => {
            values.set(value.id, value);
        });
        const list = vi.fn(async () =>
            Array.from(values.values(), (value) => ({
                id: value.id,
                title: value.title,
                state: "active"
            }))
        );
        return { values, get, put, list };
    };

    it("migrates all six titles and preserves user notes and item contents, then performs no writes on retry", async () => {
        const access = fixture();
        expect(await migrateInfrastructureItems(access, "vault")).toBe(0);
        expect(access.put).toHaveBeenCalledTimes(6);
        for (const value of access.values.values()) {
            expect(value.title.startsWith("MoneyTag ")).toBe(true);
            expect(value.notes.startsWith("Keep these user instructions.")).toBe(true);
            expect(value.tags).toEqual(["preserve"]);
        }
        access.put.mockClear();
        expect(await migrateInfrastructureItems(access, "vault")).toBe(0);
        expect(access.put).not.toHaveBeenCalled();
    });

    it("rejects collisions and unexpected active items before writing", async () => {
        const access = fixture();
        access.values.set("extra", { ...item, id: "extra", title: "MoneyTag GitHub" });
        expect(await migrateInfrastructureItems(access, "vault")).toBe(1);
        expect(access.put).not.toHaveBeenCalled();
        access.values.delete("0");
        expect(await migrateInfrastructureItems(access, "vault")).toBe(1);
        expect(access.put).not.toHaveBeenCalled();
        access.values.set("0", { ...item, id: "0", title: "Pulumi" });
        access.values.set("extra", { ...item, id: "extra", title: "Unrelated" });
        expect(await migrateInfrastructureItems(access, "vault")).toBe(1);
        expect(access.put).not.toHaveBeenCalled();
    });

    it("replaces only exact legacy managed notes blocks", () => {
        const note = infrastructureNotes[2];
        if (note == null) throw new Error("missing fixture");
        const original = `User MoneyFlow notes stay.\n\nMoneyFlow infrastructure — access and usage\n${note.legacyDescription}\n\nMore user notes.`;
        const migrated = appendInfrastructureNotes(
            original,
            note.description,
            note.legacyDescription
        );
        expect(migrated).toContain("User MoneyFlow notes stay.");
        expect(migrated).toContain("More user notes.");
        expect(migrated).toContain("bentefay/moneythread");
        expect(migrated).not.toContain(note.legacyDescription);
        expect(appendInfrastructureNotes(migrated, note.description, note.legacyDescription)).toBe(
            migrated
        );
    });

    it("detects modified secret fields during post-write verification", async () => {
        const access = fixture();
        access.put.mockImplementation(async (value: Item) => {
            access.values.set(value.id, { ...value, tags: ["unexpected"] });
        });
        expect(await migrateInfrastructureItems(access, "vault")).toBe(1);
        expect(access.put).toHaveBeenCalledTimes(1);
    });
});
