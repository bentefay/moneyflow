/**
 * Derived from canonical live rows on each document revision. Never write aggregates into Loro:
 * two concurrent edits to different rows could overwrite one another's extrema.
 */
import type { Transaction } from "./schema";

interface Summary {
    count: number;
    /** Signed minor units. Blank rows count toward pagination but have no amount. */
    min: number | undefined;
    max: number | undefined;
    firstDate: number;
    lastDate: number;
}

export type DayAmounts = Readonly<Summary>;
type MonthAmounts = DayAmounts & { readonly days: ReadonlyMap<number, DayAmounts> };
type YearAmounts = DayAmounts & { readonly months: ReadonlyMap<number, MonthAmounts> };
export type AccountAmounts = DayAmounts & { readonly years: ReadonlyMap<number, YearAmounts> };

function emptySummary(dateKey: number): Summary {
    return { count: 0, min: undefined, max: undefined, firstDate: dateKey, lastDate: dateKey };
}

function includeAmount(summary: Summary, amount: number) {
    if (summary.min == null || amount < summary.min) summary.min = amount;
    if (summary.max == null || amount > summary.max) summary.max = amount;
}

export function addLiveAmount(
    days: Map<string, Summary>,
    dateKey: number,
    transaction: Transaction
) {
    if (transaction.deletedAt != null) return;
    const day = days.get(transaction.accountId) ?? emptySummary(dateKey);
    day.count += 1;
    if (transaction.amount != null) includeAmount(day, transaction.amount);
    days.set(transaction.accountId, day);
}

function merge(target: Summary, source: DayAmounts) {
    target.firstDate = target.count
        ? Math.min(target.firstDate, source.firstDate)
        : source.firstDate;
    target.count += source.count;
    target.lastDate = Math.max(target.lastDate, source.lastDate);
    if (source.min != null) includeAmount(target, source.min);
    if (source.max != null) includeAmount(target, source.max);
}

export interface DailyAmounts {
    readonly dateKey: number;
    readonly liveByAccount: ReadonlyMap<string, DayAmounts>;
}

export function rollUpAmounts(
    groups: readonly DailyAmounts[]
): ReadonlyMap<string, AccountAmounts> {
    type Month = Summary & { days: Map<number, DayAmounts> };
    type Year = Summary & { months: Map<number, Month> };
    type Account = Summary & { years: Map<number, Year> };
    const accounts = new Map<string, Account>();
    for (const { dateKey, liveByAccount } of groups) {
        const year = Math.floor(dateKey / 10000);
        const monthDay = dateKey - year * 10000;
        const month = Math.floor(monthDay / 100);
        for (const [id, day] of liveByAccount) {
            const account = accounts.get(id) ?? {
                ...emptySummary(dateKey),
                years: new Map<number, Year>()
            };
            const annual = account.years.get(year) ?? {
                ...emptySummary(dateKey),
                months: new Map<number, Month>()
            };
            const monthly = annual.months.get(month) ?? {
                ...emptySummary(dateKey),
                days: new Map<number, DayAmounts>()
            };
            monthly.days.set(monthDay % 100, day);
            annual.months.set(month, monthly);
            account.years.set(year, annual);
            accounts.set(id, account);
            merge(monthly, day);
            merge(annual, day);
            merge(account, day);
        }
    }
    return accounts;
}

/** Descend only at the two edges of the window. A covered branch contributes in constant time. */
export function amountsInWindow(account: AccountAmounts, start: number, end: number): DayAmounts {
    if (account.firstDate >= start && account.lastDate <= end) return account;
    const result = emptySummary(start);
    function needsChildren(node: DayAmounts): boolean {
        if (node.lastDate < start || node.firstDate > end) return false;
        if (node.firstDate < start || node.lastDate > end) return true;
        merge(result, node);
        return false;
    }
    if (needsChildren(account)) {
        for (const year of account.years.values()) {
            if (!needsChildren(year)) continue;
            for (const month of year.months.values()) {
                if (!needsChildren(month)) continue;
                for (const day of month.days.values()) {
                    if (day.firstDate >= start && day.firstDate <= end) merge(result, day);
                }
            }
        }
    }
    return result;
}
