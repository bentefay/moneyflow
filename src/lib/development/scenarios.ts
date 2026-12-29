import { Temporal } from "temporal-polyfill";

import { DEFAULT_ACCOUNT, DEFAULT_ACCOUNT_ID, DEFAULT_STATUS_IDS } from "@/lib/crdt/defaults";
import { createDescriptionAlias } from "@/lib/crdt/description-aliases";
import { createFieldRule, type CreateFieldRuleInput } from "@/lib/crdt/field-rule-mutations";
import { commitImportBatch, type ImportBatchTransactionInput } from "@/lib/crdt/import-commit";
import type { AccountInput, TagInput, VaultState } from "@/lib/crdt/schema";
import { getEntriesOfLoroMap } from "@/lib/crdt/utils";
import { asMinorUnits } from "@/lib/domain/currency";
import { getNextTagColor } from "@/lib/domain/tag-colors";
import { asTransactionId } from "@/lib/domain/transaction-id";
import { asPercentage } from "@/types";

import { scenarios } from "./catalog";

// Dates and values are repeatable. A new run still gets fresh entity ids like a normal import.
const start = Temporal.PlainDate.from("2026-01-01");
const market = "RIVER MARKET 103";

function addTag(state: VaultState, name: string, parentTagId?: string) {
    const id = crypto.randomUUID();
    const color = getNextTagColor(getEntriesOfLoroMap(state.tags).map(([, tag]) => tag.color));
    const tags: Record<string, TagInput> = state.tags;
    tags[id] = { id, name, color, parentTagId, isTransfer: false, deletedAt: undefined };
    return id;
}

function addAccount(
    state: VaultState,
    name: string,
    ownerships: AccountInput["ownerships"],
    currency?: AccountInput["currency"]
) {
    const id = crypto.randomUUID();
    const accounts: Record<string, AccountInput> = state.accounts;
    accounts[id] = { ...DEFAULT_ACCOUNT, id, name, ownerships, currency };
    return id;
}

function rule(
    state: VaultState,
    descriptionText: string,
    outputs: CreateFieldRuleInput["outputs"],
    reach?: CreateFieldRuleInput["reach"]
) {
    const result = createFieldRule(state, {
        id: crypto.randomUUID(),
        descriptionText,
        outputs,
        reach,
        createdAtEpochMs: Temporal.Now.instant().epochMilliseconds
    });
    if (!result.ok) throw new Error("Could not create a scenario rule");
}

function purchase(
    date: Temporal.PlainDate,
    description: string,
    cents: number,
    accountId: string = DEFAULT_ACCOUNT_ID,
    allocations?: Readonly<Record<string, number>>
) {
    return {
        id: crypto.randomUUID(),
        date,
        description,
        amount: asMinorUnits(cents),
        accountId,
        allocations,
        statusId: DEFAULT_STATUS_IDS.PAID,
        duplicateOf: null
    };
}

function statement(
    state: VaultState,
    fileName: string,
    rows: readonly Omit<ImportBatchTransactionInput, "importRowIndex">[]
) {
    const result = commitImportBatch(state, {
        importId: crypto.randomUUID(),
        fileName,
        creationInstant: Temporal.Now.instant(),
        transactions: rows.map((row, importRowIndex) => ({ ...row, importRowIndex }))
    });
    if ("error" in result) throw new Error(result.error);
}

function marketRule(state: VaultState) {
    const aliasId = crypto.randomUUID();
    const created = createDescriptionAlias(state, { aliasId, name: "River Market" });
    if (!created.ok) throw new Error("Could not create the market alias");
    const food = addTag(state, "Food");
    const groceries = addTag(state, "Groceries", food);
    rule(state, market, {
        descriptionAlias: { aliasId },
        tags: { mode: "add", tagIds: [groceries] }
    });
}

function personal(state: VaultState) {
    marketRule(state);
    const savings = addAccount(state, "Savings", DEFAULT_ACCOUNT.ownerships);
    rule(state, "METRO CARD", { tags: { mode: "add", tagIds: [addTag(state, "Transport")] } });
    for (let months = 0; months < 6; months++) {
        const first = start.add({ months });
        statement(state, first.toString().slice(0, 7) + ".csv", [
            purchase(first, "SALARY", 435000),
            purchase(first.add({ days: 1 }), "MONTHLY RENT", -156000),
            purchase(first.add({ days: 2 }), market, -9742 - months * 131),
            purchase(first.add({ days: 8 }), "METRO CARD", -2500),
            purchase(first.add({ days: 15 }), market, -8125 - months * 208),
            purchase(first.add({ days: 23 }), "SAVINGS INTEREST", 321 + 12 * months, savings)
        ]);
    }
}

function household(state: VaultState, alex: string, sam: string, jo?: string) {
    marketRule(state);
    const samAccount = addAccount(state, "Sam’s account", { [sam]: asPercentage(100) });
    const equal = { [alex]: 50, [sam]: 50 };
    statement(state, "household.csv", [
        purchase(start, market, -12000, DEFAULT_ACCOUNT_ID, { [alex]: 60, [sam]: 40 }),
        purchase(start.add({ days: 1 }), "POWER CO", -9000, DEFAULT_ACCOUNT_ID, equal),
        purchase(start.add({ days: 2 }), "HOME INTERNET", -6000, samAccount, equal),
        purchase(start.add({ days: 3 }), "PIZZA GARDEN", -4800, samAccount, equal)
    ]);
    if (!jo) return;
    const joint = addAccount(state, "Joint account", {
        [alex]: asPercentage(60),
        [sam]: asPercentage(40)
    });
    const travel = addAccount(state, "Jo’s travel card", { [jo]: asPercentage(100) }, "EUR");
    statement(state, "shared-expenses.csv", [
        purchase(start.add({ days: 4 }), "FURNITURE", -42000, joint, {
            [alex]: 40,
            [sam]: 35,
            [jo]: 25
        }),
        purchase(start.add({ days: 5 }), "REIMBURSEMENT FROM SAM", 2000, DEFAULT_ACCOUNT_ID, {
            [sam]: 100
        }),
        purchase(start.add({ days: 6 }), "TRAIN TICKETS", -9000, travel, {
            [alex]: 25,
            [sam]: 25,
            [jo]: 50
        })
    ]);
}

function automation(state: VaultState) {
    marketRule(state);
    const rows = Array.from({ length: 6 }, (_, months) =>
        purchase(start.add({ months }), market, -6850 - months * 321)
    );
    rule(
        state,
        market,
        { tags: { mode: "set", tagIds: [addTag(state, "Household")] } },
        { kind: "from", date: start.add({ months: 3 }) }
    );
    rule(
        state,
        market,
        { tags: { mode: "set", tagIds: [addTag(state, "Birthday")] } },
        { kind: "transactions", ids: new Set([asTransactionId(rows[4].id)]) }
    );
    statement(state, "market.csv", rows);
}

function rawImports(state: VaultState) {
    // Monthly frequency and fixed minor units. Variable prices exercise amount filters
    // while the two similar outlet names exercise exact description matching.
    const merchants = [
        ["LUNCH BAR SOUTH BANK", 7, null],
        ["SQ *BEAN YARD WEST END", 16, null],
        ["TRANSLINK GO CARD", 10, -2000],
        ["PHONE PLAN", 1, -3500],
        ["PIZZA GARDEN 04", 3, null],
        ["SQ *BEAN YARD CBD", 5, null],
        ["BP 0426 MILTON", 4, null],
        ["CHEMIST 4092", 3, null],
        ["EFT RENT WEST END", 2, -135000],
        ["RIVER MARKET 103", 12, null],
        ["RIVER MARKET 107", 4, null],
        ["PARKING BRISBANE CITY", 4, -850],
        ["RIDESHARE *TRIP", 5, null],
        ["DIRECT DEBIT GYM", 2, -2995],
        ["HOME SUPPLIES", 3, null],
        ["METRO EXPRESS 0482", 8, null],
        ["FIBRE INTERNET", 1, -7900],
        ["PAYROLL AURORA STUDIO", 2, 325000],
        ["SAVINGS INTEREST", 1, 960],
        ["STREAM PLUS", 1, -1599],
        ["DIRECT DEBIT POWER CO", 1, null],
        ["LOCAL BAKERY POS", 3, null],
        ["PAYPAL *CITYBOOKS", 2, null]
    ] as const;
    const rows = Array.from({ length: 10 }, (_, months) =>
        merchants.flatMap(([description, frequency, fixed], merchant) =>
            Array.from({ length: frequency }, (_, occurrence) => {
                // 11 and 28 are coprime, so a merchant never repeats on the same day.
                const days = (merchant * 5 + occurrence * 11 + months * 3) % 28;
                const amount =
                    fixed ??
                    (description === "SQ *BEAN YARD WEST END"
                        ? occurrence % 4 === 0
                            ? -980
                            : -550
                        : -(490 + ((months * 3917 + merchant * 1861 + occurrence * 787) % 12010)));
                return {
                    ...purchase(start.add({ months, days }), description, amount),
                    statusId: DEFAULT_STATUS_IDS.FOR_REVIEW
                };
            })
        )
    )
        .flat()
        .sort((a, b) => Temporal.PlainDate.compare(a.date, b.date));
    statement(state, "raw-1000.csv", rows);
}

function large(state: VaultState) {
    // Leave room for edits under the sync API’s 10 MiB base64 snapshot limit.
    const first = start.subtract({ years: 2 });
    const rows = Array.from({ length: 20_000 }, (_, index) =>
        purchase(
            first.add({ days: Math.floor(index / 30) }),
            "MERCHANT " + (index % 250),
            index % 30 === 0 ? 150000 : -(100 + ((index * 37) % 18000))
        )
    );
    statement(state, "large.csv", rows);
}

/** Called once inside a new vault's mirror action. The owner must be first in memberHashes. */
export function populateScenario(
    state: VaultState,
    scenario: string,
    memberHashes: readonly string[]
): void {
    const definition = scenarios.find((item) => item.id === scenario);
    if (!definition) throw new Error("Unknown developer scenario");
    if (definition.id === "fresh") return;
    if (
        memberHashes.length !== definition.people.length ||
        new Set(memberHashes).size !== memberHashes.length
    )
        throw new Error("Incorrect scenario membership");
    state.preferences.name = definition.name;
    const people = getEntriesOfLoroMap(state.people);
    const members = memberHashes.map((hash, index) => {
        const person = people.find(([, candidate]) => candidate.linkedUserId === hash)?.[1];
        if (!person) throw new Error("Missing linked scenario member");
        person.name = definition.people[index];
        return person.id;
    });
    const account = state.accounts[DEFAULT_ACCOUNT_ID];
    if (!account || typeof account !== "object") throw new Error("Missing default account");
    account.name = "Alex’s account";
    state.preferences.defaultCurrency = "AUD";
    switch (definition.id) {
        case "personal":
            return personal(state);
        case "complex":
        case "household":
            return household(state, members[0], members[1], members[2]);
        case "automation":
            return automation(state);
        case "raw":
            return rawImports(state);
        case "large":
            return large(state);
    }
}
