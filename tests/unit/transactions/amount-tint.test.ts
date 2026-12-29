import { expect, it } from "vitest";

import { amountTint, rangesByCurrency } from "@/components/features/transactions/amount-tint";
it("scales debits and credits independently across accounts in one currency", () => {
    const ranges = rangesByCurrency(
        new Map([
            ["a", { credit: 400, debit: 20 }],
            ["b", { credit: 100, debit: 900 }],
            ["c", { credit: 90000, debit: 70000 }]
        ]),
        (id) => (id === "c" ? "JPY" : "AUD")
    );
    const range = ranges.get("AUD");
    expect(range).toEqual({ credit: 400, debit: 900 });
    expect(amountTint(400, range)).toContain("emerald-500) 19%");
    expect(amountTint(-900, range)).toContain("red-500) 19%");
    expect(amountTint(100, range)).toContain("emerald-500) 11%");
    expect(amountTint(-225, range)).toContain("red-500) 11%");
    expect(amountTint(undefined, range)).toBeUndefined();
    expect(amountTint(0, range)).toBeUndefined();
    expect(amountTint(10, undefined)).toBeUndefined();
});
