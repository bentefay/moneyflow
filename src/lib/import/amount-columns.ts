import {
    getMinorUnitMultiplier,
    toMinorUnitsForCurrency,
    type MoneyMinorUnits
} from "@/lib/domain/currency";

import { parseNumber } from "./csv";
import type { FormattingSettings, ImportConfig } from "./types";

type Mappings = ImportConfig["columnMappings"];
type AmountColumns =
    | { kind: "signed"; index: number; negative: "debit" | "credit" }
    | { kind: "split"; debit: number; credit: number };

export function amountColumns(mappings: Mappings): AmountColumns | null {
    const fields = new Map(
        Object.entries(mappings).map(([index, field]) => [field, Number(index)])
    );
    const amount = fields.get("amount");
    const inverted = fields.get("invertedAmount");
    const debit = fields.get("debit");
    const credit = fields.get("credit");
    if (debit != null || credit != null) {
        return debit != null && credit != null && amount == null && inverted == null
            ? { kind: "split", debit, credit }
            : null;
    }
    if (amount != null && inverted == null)
        return { kind: "signed", index: amount, negative: "debit" };
    if (inverted != null && amount == null)
        return { kind: "signed", index: inverted, negative: "credit" };
    return null;
}

function amountMode(field: string) {
    if (field === "amount" || field === "invertedAmount") return "signed";
    if (field === "debit" || field === "credit") return "split";
    return null;
}

/** Both mapping controls switch between one signed column and a pair as a unit. */
export function mapImportColumn(mappings: Mappings, index: number, field: string) {
    const mode = amountMode(field);
    const next = Object.fromEntries(
        Object.entries(mappings).filter(
            ([key, value]) =>
                key !== String(index) &&
                value !== field &&
                !(mode && amountMode(value) && mode !== amountMode(value))
        )
    );
    if (field !== "__ignore__" && field !== "__none__") next[index] = field;
    return next;
}

export function amountSamples(mappings: Mappings, rows: readonly string[][]) {
    const columns = amountColumns(mappings);
    if (!columns) return [];
    return rows
        .flatMap((row) =>
            columns.kind === "signed"
                ? [row[columns.index]]
                : [row[columns.debit], row[columns.credit]]
        )
        .filter((value) => value?.trim());
}

type ParsedAmount = { ok: true; amount: MoneyMinorUnits } | { ok: false; message: string };
export function readAmount(
    row: string[],
    columns: AmountColumns | null,
    formatting: FormattingSettings,
    currency: string
): ParsedAmount {
    const parse = (value: string) =>
        parseNumber(value, formatting.thousandSeparator, formatting.decimalSeparator);
    const missing = { ok: false, message: "Missing amount" } as const;
    if (!columns) return missing;
    function convert(value: number, raw: string): ParsedAmount {
        if (!Number.isSafeInteger(Math.round(value * getMinorUnitMultiplier(currency))))
            return { ok: false, message: `Invalid amount: ${raw}` };
        return { ok: true, amount: toMinorUnitsForCurrency(value, currency) };
    }
    if (columns.kind === "signed") {
        const raw = row[columns.index];
        if (!raw?.trim()) return missing;
        const value = parse(raw);
        return convert(columns.negative === "credit" ? -value : value, raw);
    }
    const debit = row[columns.debit]?.trim();
    const credit = row[columns.credit]?.trim();
    if (!debit && !credit) return missing;
    const spent = debit ? parse(debit) : 0;
    const received = credit ? parse(credit) : 0;
    if (!Number.isFinite(spent) || !Number.isFinite(received))
        return { ok: false, message: "Invalid debit or credit" };
    if (spent !== 0 && received !== 0)
        return { ok: false, message: "Both Debit and Credit have nonzero amounts" };
    // Some banks already sign debits. The column determines direction in a split export.
    return convert(Math.abs(received) - Math.abs(spent), debit || credit);
}
