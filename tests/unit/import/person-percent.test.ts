import { Temporal } from "temporal-polyfill";
import { expect, it } from "vitest";

import { computeImportPreview, createImportSession } from "@/hooks/use-import-state";
import type { ImportTemplate } from "@/lib/crdt/schema";
import { parseClipboard } from "@/lib/import/clipboard";
import { personPercentField } from "@/lib/import/person-percent";
import { DEFAULT_IMPORT_CONFIG } from "@/lib/import/types";

const active = new Set(["alex", "sam"]);
const template: ImportTemplate = {
    $cid: "template",
    deletedAt: undefined,
    formatting: { ...DEFAULT_IMPORT_CONFIG.formatting, $cid: "formatting" },
    duplicateDetection: { ...DEFAULT_IMPORT_CONFIG.duplicateDetection, $cid: "duplicates" },
    id: "splits",
    name: "Shared costs",
    lastUsedAt: Temporal.Instant.from("2026-07-03T00:00:00Z"),
    oldTransactionFilter: {
        ...DEFAULT_IMPORT_CONFIG.oldTransactionFilter,
        $cid: "filter",
        cutoffDate: undefined
    },
    columnMappings: {
        $cid: "mappings",
        0: "date",
        1: "amount",
        2: personPercentField("alex"),
        3: personPercentField("sam")
    }
};
const csv = [
    "Date,Amount,Alex %,Sam %",
    "2026-07-03,20,50,50%",
    "2026-07-04,10,12.5 %,87.5",
    "2026-07-05,40,0,",
    "2026-07-06,55,,",
    "2026-07-07,30,-10,110",
    "2026-07-08,15,,30"
].join("\n");

it.each(["csv", "paste"])(
    "reuses saved percentage mappings for %s and preserves explicit splits",
    (source) => {
        const pasted = source === "paste" ? parseClipboard(csv.replaceAll(",", "\t")) : undefined;
        if (pasted === null) throw Error("Rejected table");
        const session = createImportSession(csv, "Sheet", [], [template], pasted);
        const { previewTransactions } = computeImportPreview(session, [], "USD", [], active);
        expect(previewTransactions.every((row) => row.status === "valid")).toBe(true);
        expect(previewTransactions.map((row) => row.allocations)).toEqual([
            { alex: 50, sam: 50 },
            { alex: 12.5, sam: 87.5 },
            { alex: 0 },
            undefined,
            { alex: -10, sam: 110 },
            { sam: 30 }
        ]);
    }
);

it("accepts decimal commas only when configured and rejects malformed cells", () => {
    const pasted = parseClipboard(
        [
            "Date\tAmount\tAlex\tSam",
            "2026-07-03\t10\t12,5%\t87,5",
            "2026-07-04\t20\t12.5\t87,5",
            "2026-07-05\t20\t50%%\t50",
            "2026-07-06\t20\ttext\t50",
            "2026-07-07\t20\t50\t" + "9".repeat(400)
        ].join("\n")
    );
    if (!pasted) throw Error("Rejected table");
    const session = createImportSession(
        "",
        "Clipboard",
        [],
        [
            {
                ...template,
                formatting: {
                    ...template.formatting,
                    decimalSeparator: ",",
                    thousandSeparator: "."
                }
            }
        ],
        pasted
    );
    const { previewTransactions } = computeImportPreview(session, [], "USD", [], active);
    expect(previewTransactions[0].allocations).toEqual({ alex: 12.5, sam: 87.5 });
    expect(previewTransactions.slice(1)).toHaveLength(4);
    for (const row of previewTransactions.slice(1)) {
        expect(row.status).toBe("invalid");
        expect(row.validationErrors.join()).toMatch(/percentage/i);
        expect(row.allocations).toBeUndefined();
    }
});

it.each<Record<string, string>>([
    { 3: personPercentField("deleted") },
    { 3: personPercentField("alex") },
    { 5: personPercentField("sam"), 3: "ignore" }
])("rejects incompatible saved mappings even on blank rows %o", (mappings) => {
    const session = createImportSession(csv, "Sheet", [], [template]);
    session.config = {
        ...session.config,
        columnMappings: { ...template.columnMappings, ...mappings }
    };
    const result = computeImportPreview(session, [], "USD", [], active);
    expect(result.previewTransactions).toHaveLength(6);
    expect(
        result.previewTransactions.every(
            (row) => row.status === "invalid" && row.validationErrors.join().includes("percentage")
        )
    ).toBe(true);
});

it("does not infer allocations from names", () => {
    const session = createImportSession(csv, "Sheet", [], []);
    expect(
        computeImportPreview(session, [], "USD", [], active).previewTransactions[0].allocations
    ).toBeUndefined();
});
