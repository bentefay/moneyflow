import {
    asMinorUnits,
    getMinorUnitMultiplier,
    toMinorUnitsForCurrency,
    type MoneyMinorUnits
} from "@/lib/domain/currency";

import { parseNumber } from "./csv";
import type { FormattingSettings, ImportConfig } from "./types";

type Mappings = ImportConfig["columnMappings"];
type AmountField = "credit" | "debit" | "amount" | "invertedAmount";
type AmountColumn = { readonly index: number; readonly field: AmountField };

export function isAmountField(field: string): field is AmountField {
    return (
        field === "amount" || field === "invertedAmount" || field === "debit" || field === "credit"
    );
}

export function amountColumns(mappings: Mappings): AmountColumn[] {
    return Object.entries(mappings).flatMap(([key, field]) =>
        isAmountField(field) ? [{ index: Number(key), field }] : []
    );
}

/** Amounts can repeat. Other fields move to the newly selected column. */
export function mapImportColumn(mappings: Mappings, index: number, field: string) {
    const next = Object.fromEntries(
        Object.entries(mappings).filter(
            ([key, value]) => key !== String(index) && (value !== field || isAmountField(field))
        )
    );
    if (field !== "__ignore__" && field !== "__none__") next[index] = field;
    return next;
}

export function amountSamples(mappings: Mappings, rows: readonly string[][]) {
    const columns = amountColumns(mappings);
    return rows
        .flatMap((row) => columns.map(({ index }) => row[index]))
        .filter((value) => value?.trim());
}

const signedValue = {
    credit: Math.abs,
    debit: (value: number) => -Math.abs(value),
    amount: (value: number) => value,
    invertedAmount: (value: number) => -value
} satisfies Record<AmountField, (value: number) => number>;

type ParsedAmount = { ok: true; amount: MoneyMinorUnits } | { ok: false; message: string };
export function readAmount(
    row: string[],
    columns: readonly AmountColumn[],
    formatting: FormattingSettings,
    currency: string
): ParsedAmount {
    // Sum in minor units so fractional amounts cannot introduce floating point drift.
    let total: number | undefined;
    for (const { index, field } of columns) {
        const raw = row[index]?.trim();
        if (!raw) continue;
        const value = signedValue[field](
            parseNumber(raw, formatting.thousandSeparator, formatting.decimalSeparator)
        );
        if (!Number.isSafeInteger(Math.round(value * getMinorUnitMultiplier(currency))))
            return { ok: false, message: `Invalid amount in column ${index + 1}: ${raw}` };
        total = (total ?? 0) + toMinorUnitsForCurrency(value, currency);
        if (!Number.isSafeInteger(total)) return { ok: false, message: "Invalid combined amount" };
    }
    return total == null
        ? { ok: false, message: "Missing amount" }
        : { ok: true, amount: asMinorUnits(total) };
}
