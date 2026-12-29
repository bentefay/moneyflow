import { expect, it } from "vitest";

import { computeImportPreview, createImportSession } from "@/hooks/use-import-state";
import { parseClipboard } from "@/lib/import/clipboard";

const headings =
    "   \tDescription\tDebit\tCredit\tPosition\t% A\t% B\tTax\tA\tB\tC\tC Debt\tA Debt\tPayed\tCategory";
const statement = [
    headings,
    "30/06/2026\tCafe\t-$16.08\t\t\t\t\t\t$0.00\t$0.00\t$0.00\t$0.00\t$0.00\t0",
    "01/07/2026\tRefund\t\t$3.20",
    "02/07/2026\tCoffee\t5.60\t0",
    "03/07/2026\tAmbiguous\t1\t2",
    "04/07/2026\tMissing\t\t",
    "05/07/2026\tMalformed\tbad\t0"
].join("\n");

it.each(["csv", "paste"])("reads split amounts under a blank date heading in %s", (source) => {
    const content = source === "paste" ? statement : statement.replaceAll("\t", ",");
    const parsed = source === "paste" ? parseClipboard(content) : undefined;
    if (parsed === null) throw Error("Rejected table");
    const session = createImportSession(content, "Sheet", [], [], parsed);
    expect(session.config.columnMappings).toMatchObject({
        0: "date",
        1: "description",
        2: "debit",
        3: "credit"
    });
    const { previewTransactions } = computeImportPreview(session, [], "USD", []);
    expect(previewTransactions[0]).toMatchObject({
        date: "2026-06-30",
        description: "Cafe",
        amount: -1608
    });
    expect(previewTransactions[1]).toMatchObject({ date: "2026-07-01", amount: 320 });
    expect(previewTransactions[2].amount).toBe(-560);
    expect(previewTransactions.slice(3).map((tx) => tx.status)).toEqual([
        "invalid",
        "invalid",
        "invalid"
    ]);
});

it.each([
    ["amount", -1234, 567],
    ["invertedAmount", 1234, -567]
])("interprets signed %s with the selected convention", (field, first, second) => {
    const session = createImportSession(
        "Date,Amount\n2026-07-03,-12.34\n2026-07-04,+5.67",
        "Signed",
        [],
        []
    );
    session.config = { ...session.config, columnMappings: { 0: "date", 1: String(field) } };
    expect(
        computeImportPreview(session, [], "USD", []).previewTransactions.map((tx) => tx.amount)
    ).toEqual([first, second]);
});
