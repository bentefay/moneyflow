import type { LoroDoc } from "loro-crdt";

// Inspect the merged diff, including dependencies released by this import.
// A structural edit can replace an entire subtree of transaction references.
export function affectsAliasReferences(
    doc: LoroDoc,
    before: ReturnType<LoroDoc["frontiers"]>
): boolean {
    return doc.diff(before, doc.frontiers(), false).some(([id, diff]) => {
        const path = doc.getPathToContainer(id);
        if (!path || path[0] === "descriptionAliases") return true;
        if (path[0] !== "transactions") return false;

        // Both parent and nested transactions store these leaf collections.
        const field = path.at(-1);
        if (typeof path.at(-2) === "number" && (field === "tagIds" || field === "allocations")) {
            return false;
        }
        if (diff.type !== "map") return true;
        return Object.entries(diff.updated).some(
            ([key, value]) =>
                key === "id" ||
                key === "descriptionAliasId" ||
                key === "deletedAt" ||
                value == null ||
                typeof value === "object"
        );
    });
}
