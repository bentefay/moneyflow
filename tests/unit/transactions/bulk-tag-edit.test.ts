import { describe, expect, it } from "vitest";

import { editedTagIds } from "@/components/features/transactions/bulk-tag-edit";

describe("bulk tag edits", () => {
    it("adds to each row independently in display order without repeated tags", () => {
        const edit = { kind: "add", tagIds: ["work", "travel", "work"] } as const;
        expect(editedTagIds(["food", "travel"], edit)).toEqual(["food", "travel", "work"]);
        expect(editedTagIds([], edit)).toEqual(["work", "travel"]);
    });

    it("removes every occurrence of chosen tags and keeps the rest", () => {
        expect(
            editedTagIds(["travel", "food", "travel", "personal"], {
                kind: "remove",
                tagIds: ["travel", "work", "personal"]
            })
        ).toEqual(["food"]);
    });

    it("replaces the complete set or explicitly clears it", () => {
        expect(editedTagIds(["food"], { kind: "replace", tagIds: ["work", "travel"] })).toEqual([
            "work",
            "travel"
        ]);
        expect(editedTagIds(["work", "food"], { kind: "clear" })).toEqual([]);
    });
});
