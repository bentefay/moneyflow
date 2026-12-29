import type { AmountRange } from "@/lib/crdt/transaction-cursor";

/** Never compare minor units from different currencies. */
export function rangesByCurrency(
    ranges: ReadonlyMap<string, AmountRange>,
    currencyForAccount: (id: string) => string
) {
    const currencies = new Map<string, AmountRange>();
    for (const [id, range] of ranges) {
        const currency = currencyForAccount(id);
        const previous = currencies.get(currency);
        currencies.set(currency, {
            debit: Math.max(previous?.debit ?? 0, range.debit),
            credit: Math.max(previous?.credit ?? 0, range.credit)
        });
    }
    return currencies;
}

export function amountTint(value: number | undefined, range: AmountRange | undefined) {
    if (!value || !range) return undefined;
    const limit = value < 0 ? range.debit : range.credit;
    if (!limit) return undefined;
    // A square-root scale keeps everyday spending visible beside large, infrequent payments.
    const strength = Math.sqrt(Math.min(1, Math.abs(value) / limit));
    const color = value < 0 ? "var(--color-red-500)" : "var(--color-emerald-500)";
    return `color-mix(in srgb, ${color} ${Math.round(3 + 16 * strength)}%, transparent)`;
}
