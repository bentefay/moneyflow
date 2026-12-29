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
    expect(previewTransactions[3].amount).toBe(100);
    expect(previewTransactions.slice(4).map((tx) => tx.status)).toEqual(["invalid", "invalid"]);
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

it.each(["csv", "paste"])("adds two explicitly signed columns in %s", (source) => {
    const text = [
        "Date\tIncoming\tOutgoing",
        "2026-07-01\t5\t25",
        "2026-07-02\t\t-4",
        "2026-07-03\t-3\t",
        "2026-07-04\tbad\t2",
        "2026-07-05\t\t"
    ].join("\n");
    const parsed = source === "paste" ? parseClipboard(text) : undefined;
    if (parsed === null) throw Error("Rejected table");
    const session = createImportSession(text.replaceAll("\t", ","), "Signed", [], [], parsed);
    session.config = {
        ...session.config,
        columnMappings: { 0: "date", 1: "amount", 2: "invertedAmount" }
    };
    const rows = computeImportPreview(session, [], "USD", []).previewTransactions;
    expect(rows.map((row) => (row.status === "invalid" ? null : row.amount))).toEqual([
        -2000,
        400,
        -300,
        null,
        null
    ]);
});

it.each([
    ["Debit", "25", -2500],
    ["Credit", "-25", 2500]
] as const)("detects a standalone %s as an absolute amount", (header, value, expected) => {
    const session = createImportSession(`Date,${header}\n2026-07-02,${value}`, "Bank", [], []);
    expect(computeImportPreview(session, [], "USD", []).previewTransactions[0].amount).toBe(
        expected
    );
});

it("adds repeated amounts in cents and rejects malformed or unsafe totals", () => {
    const session = createImportSession(
        "Date,A,B,C,D\n2026-07-02,0.10,0.20,-0.30,\n2026-07-03,1,2,bad,3\n2026-07-04,90000000000000,90000000000000,0,0",
        "Combined",
        [],
        []
    );
    session.config = {
        ...session.config,
        columnMappings: { 0: "date", 1: "credit", 2: "credit", 3: "debit", 4: "amount" }
    };
    const rows = computeImportPreview(session, [], "USD", []).previewTransactions;
    expect(rows[0]).toMatchObject({ status: "valid", amount: 0 });
    expect(rows.slice(1).map((row) => row.status)).toEqual(["invalid", "invalid"]);
});
