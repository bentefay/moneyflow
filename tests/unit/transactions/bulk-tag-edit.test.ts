import { describe, expect, it } from "vitest";

import { editedTagIds, tagCounts } from "@/components/features/transactions/bulk-tag-edit";

describe("bulk tag edits", () => {
    it("counts transactions per tag, even with repeated ids or untagged rows", () => {
        expect(
            tagCounts([
                { tagIds: ["food", "food", "travel"] },
                { tagIds: ["travel"] },
                { tagIds: [] }
            ])
        ).toEqual(
            new Map([
                ["food", 1],
                ["travel", 2]
            ])
        );
    });
    it("adds and removes in one pass while preserving mixed assignments", () => {
        const edit = { add: ["work", "travel"], remove: new Set(["old"]), createdTags: [] };
        expect(editedTagIds(["food", "travel", "old", "old"], edit)).toEqual([
            "food",
            "travel",
            "work"
        ]);
        expect(editedTagIds([], edit)).toEqual(["work", "travel"]);
    });
    it("can clear the union and optionally replace it", () => {
        const clear = { remove: new Set(["food", "travel"]), createdTags: [], add: [] };
        expect(editedTagIds(["food"], clear)).toEqual([]);
        expect(editedTagIds(["travel"], { ...clear, add: ["work"] })).toEqual(["work"]);
    });
});
