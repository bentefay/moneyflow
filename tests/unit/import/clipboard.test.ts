import { expect, it } from "vitest";

import { parseClipboard } from "@/lib/import/clipboard";

it.each([
    ['2026-01-01\t"Shop, Inc., Ltd.\t""A"""\t12.00', 'Shop, Inc., Ltd.\t"A"'],
    ['2026-01-01,"Shop,\nInc.",12.00\r\n', "Shop,\nInc."]
])("reads a single quoted transaction without dropping it as a header", (text, description) => {
    expect(parseClipboard(text)).toMatchObject({
        rows: [["2026-01-01", description, "12.00"]],
        hasHeaders: false
    });
});

it.each(["", "just words", "date,amount\n2026-07-25", '2026-07-25,"unclosed,10.00'])(
    "rejects malformed clipboard input",
    (text) => {
        expect(parseClipboard(text)).toBeNull();
    }
);
