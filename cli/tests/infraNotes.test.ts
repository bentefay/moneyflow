import type { Item } from "@1password/sdk";
import { ItemCategory, ItemFieldType } from "@1password/sdk";
import { describe, expect, it, vi } from "vitest";

import {
    appendInfrastructureNotes,
    databaseAdministrationNote,
    cleanAuditedNotes,
    sameItemExceptTitleNotesAndRevision,
    infrastructureNotes,
    updateSupabaseInstructions,
    replaceSupabaseCreationInstructions,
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
                    tags: ["preserve"],
                    fields: [
                        {
                            id: "password",
                            title: "Password",
                            fieldType: ItemFieldType.Concealed,
                            value: "sensitive-canary"
                        },
                        ...(["Pulumi", "GitHub", "Vercel", "Supabase"].includes(note.oldTitle)
                            ? [
                                  {
                                      id: "label",
                                      title: "token name",
                                      fieldType: ItemFieldType.Text,
                                      value: "moneyflow-pulumi"
                                  }
                              ]
                            : [])
                    ]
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
            expect(value.fields[0]?.value).toBe("sensitive-canary");
            if (value.fields.length === 2) expect(value.fields[1]?.value).toBe("moneytag-pulumi");
        }
        access.put.mockClear();
        expect(await migrateInfrastructureItems(access, "vault")).toBe(0);
        expect(access.put).not.toHaveBeenCalled();
    });

    it("leaves all six current notes intact, including their setup instructions", async () => {
        const access = fixture();
        expect(infrastructureNotes).toHaveLength(6);
        for (const [index, note] of infrastructureNotes.entries()) {
            const id = String(index);
            const target = access.values.get(id);
            if (!target) throw new Error("missing fixture");
            access.values.set(id, {
                ...target,
                title: note.title,
                notes: note.template,
                fields: target.fields.map((field) =>
                    field.title === "token name" ? { ...field, value: "moneytag-pulumi" } : field
                )
            });
        }
        expect(await migrateInfrastructureItems(access, "vault")).toBe(0);
        expect(await updateSupabaseInstructions(access, "vault")).toBe(0);
        expect(access.put).not.toHaveBeenCalled();
    });

    it("leaves the separate administration item out of the six-item migration", async () => {
        const access = fixture();
        access.values.set("admin", {
            ...item,
            id: "admin",
            title: "MoneyTag Supabase Database Administration"
        });
        expect(await migrateInfrastructureItems(access, "vault")).toBe(0);
        expect(access.get).not.toHaveBeenCalledWith("vault", "admin");
        expect(access.put).toHaveBeenCalledTimes(6);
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
        expect(migrated).toContain("bentefay/moneytag");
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
    it("rejects unexpected token label before any writes", async () => {
        const access = fixture();
        const first = access.values.get("0");
        if (first == null) throw new Error("missing");
        access.values.set("0", {
            ...first,
            fields: first.fields.map((field) =>
                field.title === "token name" ? { ...field, value: "unexpected" } : field
            )
        });
        expect(await migrateInfrastructureItems(access, "vault")).toBe(1);
        expect(access.put).not.toHaveBeenCalled();
    });
    it("cleans exact obsolete managed notes and preserves other user notes", () => {
        const obsolete =
            "MoneyFlow infrastructure — access and usage\nAccess: reported configuration is a fine-grained token for bentefay/moneyflow with Administration read/write and Metadata read. These permissions have not been independently re-audited.\nUsed by: the explicit Pulumi GitHub provider to manage repository settings and planned main-branch rules. Not used by the application at runtime or to deploy application builds.";
        expect(cleanAuditedNotes(`User notes\n${obsolete}\nKeep this.`)).toBe(
            "User notes\n\nKeep this."
        );
    });
    it("updates prior managed descriptions exactly once and is safe to retry", async () => {
        const access = fixture();
        for (const note of infrastructureNotes) {
            const target = Array.from(access.values.values()).find(
                (value) => value.title === note.oldTitle
            );
            if (target == null) throw new Error("missing fixture");
            access.values.set(target.id, {
                ...target,
                notes: `User notes\n\nMoneyTag infrastructure — access and usage\n${note.description}`
            });
        }
        expect(await migrateInfrastructureItems(access, "vault")).toBe(0);
        for (const value of access.values.values())
            expect(value.notes).not.toMatch(/moneyflow|moneythread|verif|audit/i);
        access.put.mockClear();
        expect(await migrateInfrastructureItems(access, "vault")).toBe(0);
        expect(access.put).not.toHaveBeenCalled();
    });
    it("updates only Supabase creation notes and preserves credential fields on repeat", async () => {
        const access = fixture();
        const target = access.values.get("4");
        if (target == null) throw new Error("missing fixture");
        const notes =
            "User introduction.\nHow to create or rotate:\nOld steps.\n\nMoneyTag infrastructure — access and usage\nUsed for production.";
        access.values.set("4", { ...target, title: "MoneyTag Supabase for Pulumi", notes });
        expect(await updateSupabaseInstructions(access, "vault")).toBe(0);
        expect(access.put).toHaveBeenCalledTimes(1);
        expect(access.get.mock.calls.every((args) => args[1] === "4")).toBe(true);
        expect(access.values.get("4")?.fields).toEqual(target.fields);
        expect(access.values.get("4")?.notes).toContain("User introduction.");
        expect(access.values.get("4")?.notes).toContain("Add-ons: Read only");
        for (const permission of ["Database", "Migrations", "Connection pooling"]) {
            const entry = `\n   - ${permission}: Read only\n`;
            expect(access.values.get("4")?.notes).not.toContain(entry);
            expect(databaseAdministrationNote).toContain(entry);
        }
        expect(databaseAdministrationNote).toContain("separate database administrator password");
        expect(access.values.get("4")?.notes).toContain("Used for production.");
        access.put.mockClear();
        expect(await updateSupabaseInstructions(access, "vault")).toBe(0);
        expect(access.put).not.toHaveBeenCalled();
    });
    it("rejects missing or ambiguous creation boundaries", () => {
        expect(replaceSupabaseCreationInstructions("User notes only")).toBeUndefined();
        expect(
            replaceSupabaseCreationInstructions(
                "How to create or rotate:\nHow to create or rotate:\nMoneyTag infrastructure — access and usage"
            )
        ).toBeUndefined();
    });
});
