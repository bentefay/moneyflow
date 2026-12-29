export type BulkTagEdit =
    | { readonly kind: "add" | "remove" | "replace"; readonly tagIds: readonly string[] }
    | { readonly kind: "clear" };

/** Preserve each row's existing tag order when adding or removing a selection. */
export function editedTagIds(current: readonly string[], edit: BulkTagEdit): string[] {
    switch (edit.kind) {
        case "add":
            return [...new Set([...current, ...edit.tagIds])];
        case "remove": {
            const removed = new Set(edit.tagIds);
            return current.filter((id) => !removed.has(id));
        }
        case "replace":
            return [...new Set(edit.tagIds)];
        case "clear":
            return [];
    }
}
