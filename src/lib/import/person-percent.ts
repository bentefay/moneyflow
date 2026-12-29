import { validateAllocationSet } from "@/lib/domain/allocation";

import type { ImportConfig } from "./types";

const prefix = "personPercent:";

export function personPercentField(id: string): string {
    return prefix + id;
}

export function personIdFromPercentField(field: string): string | null {
    return field.startsWith(prefix) ? field.slice(prefix.length) : null;
}

type RowSplit =
    | { ok: true; allocations?: Readonly<Record<string, number>> }
    | { ok: false; message: string };

export function createSplitReader(
    config: ImportConfig,
    width: number,
    activePersonIds: ReadonlySet<string>
): (row: readonly string[]) => RowSplit {
    const columns = new Map<string, number>();
    for (const [key, field] of Object.entries(config.columnMappings)) {
        const id = personIdFromPercentField(field);
        if (id == null) continue;
        if (!activePersonIds.has(id) || !id)
            return () => ({
                ok: false,
                message: "Choose an active person for each percentage column."
            });
        if (columns.has(id))
            return () => ({ ok: false, message: "Map only one percentage column per person." });
        const index = Number(key);
        if (!Number.isInteger(index) || String(index) !== key || index < 0 || index >= width)
            return () => ({ ok: false, message: "A mapped percentage column is missing." });
        columns.set(id, index);
    }

    if (!columns.size) return () => ({ ok: true });
    const comma = config.formatting.decimalSeparator === ",";
    const pattern = comma ? /^[+-]?(?:\d*,)?\d+$/ : /^[+-]?(?:\d*\.)?\d+$/;
    return (row) => {
        const values: Record<string, number> = {};
        for (const [id, index] of columns) {
            // A blank leaves the account's default split in place. Zero is explicit.
            const cell = row[index]?.trim();
            if (!cell) continue;
            const text = cell.replace(/%$/, "").trimEnd();
            if (!pattern.test(text))
                return { ok: false, message: `Invalid percentage in column ${index + 1}.` };
            values[id] = Number(comma ? text.replace(",", ".") : text) + 0;
        }
        if (!Object.keys(values).length) return { ok: true };
        const result = validateAllocationSet(values);
        return result.ok
            ? { ok: true, allocations: result.value }
            : { ok: false, message: "Invalid percentage." };
    };
}
