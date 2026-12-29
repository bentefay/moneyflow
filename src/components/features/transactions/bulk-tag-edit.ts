import type { TagOption } from "./cells/InlineEditableTags";

export type BulkTagEdit = {
    readonly add: readonly string[];
    readonly remove: ReadonlySet<string>;
    readonly createdTags: readonly TagOption[];
};

export function tagCounts(rows: readonly { readonly tagIds: readonly string[] }[]) {
    const counts = new Map<string, number>();
    for (const row of rows) {
        for (const id of new Set(row.tagIds)) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
}

/** Unchanged mixed tags stay on their original transactions. */
export function editedTagIds(current: readonly string[], edit: BulkTagEdit): string[] {
    return [...new Set([...current.filter((id) => !edit.remove.has(id)), ...edit.add])];
}
