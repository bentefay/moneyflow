/**
 * Production import-commit updater (P14 batch insert + HS-007/P17A field-rule application).
 *
 * This is the single seam a user's committed import runs through. It is a pure draft-style updater
 * over the full {@link VaultState}: it creates the import record, inserts every imported transaction
 * (preserving the P14 suspected-duplicate nesting), and then applies the winning field rule to each
 * imported transaction via {@link applyFieldRulesToImport}.
 *
 * Rule application is deliberately the last step, after all rows exist, so the highest-precedence
 * rule is chosen against the committed batch. It is additive to P14 (no existing insert behaviour
 * changes), bounded (one pass per imported transaction), idempotent and convergent (re-running the
 * same batch and rules yields the same state). Callers invoke it inside ONE vault action so the
 * insert and the rule application share a single undo group (P09).
 *
 * Explicit splits go through the same validated insertion boundary as manual transactions.
 * They take precedence over allocation rules only for the corresponding row at import time.
 */

import { Temporal } from "temporal-polyfill";

import { type MoneyMinorUnits } from "@/lib/domain/currency";

import { prepareInsertedAllocations } from "./allocations";
import { deleteDescriptionAliasedTransactionsByImport } from "./description-aliases";
import { applyFieldRulesToImport, type BulkFieldRuleEntry } from "./field-rules";
import {
    type InsertTransactionInput,
    insertTransaction,
    toPercentageRecord,
    type TransactionLocation
} from "./mutations";
import { findTransactionById } from "./queries";
import { type ImportInput, type VaultState } from "./schema";

/** One imported row, already parsed/mapped by the import pipeline. */
export interface ImportBatchTransactionInput {
    readonly id: string;
    readonly date: Temporal.PlainDate;
    readonly description: string;
    readonly amount: MoneyMinorUnits;
    readonly accountId: string;
    readonly statusId: string;
    readonly importRowIndex: number;
    /** Explicit percentages keyed by person ID. Blank rows leave allocation rules in control. */
    readonly allocations?: Readonly<Record<string, number>>;
    /** Id of an existing transaction this row is a suspected duplicate of, if any. */
    readonly duplicateOf: string | null;
}

export interface CommitImportBatchInput {
    readonly importId: string;
    readonly fileName: string;
    readonly creationInstant: Temporal.Instant;
    readonly transactions: readonly ImportBatchTransactionInput[];
}

function suspectedDuplicateLocation(
    state: VaultState,
    duplicateOf: string | null
): TransactionLocation | undefined {
    if (duplicateOf == null) return undefined;
    const parent = findTransactionById(state.transactions, duplicateOf);
    if (!parent) return undefined;
    return {
        accountId: parent.transaction.accountId,
        date: parent.transaction.date,
        transactionId: parent.transaction.id
    };
}

/**
 * Commit an import batch and apply active field rules to it, in place on the full vault draft.
 * Returns rule outcomes, or a validation error before any changes are made.
 */
export function commitImportBatch(
    state: VaultState,
    data: CommitImportBatchInput,
    replacementImportId?: string
): readonly BulkFieldRuleEntry[] | { readonly error: string } {
    // A person can disappear between preview and confirmation. Validate the entire batch
    // before inserting any rows or removing a previous clipboard import.
    const splits = new Map<string, ReturnType<typeof toPercentageRecord>>();
    for (const tx of data.transactions) {
        if (tx.allocations == null) continue;
        const prepared = prepareInsertedAllocations(tx.allocations);
        if (!prepared.ok) return { error: "Check the imported percentages and try again." };
        for (const personId of Object.keys(tx.allocations)) {
            const person = state.people[personId];
            if (!person || typeof person !== "object" || person.deletedAt)
                return {
                    error: "A mapped person is no longer available. Check the percentage columns."
                };
        }
        splits.set(tx.id, toPercentageRecord(prepared.value));
    }
    if (replacementImportId)
        deleteDescriptionAliasedTransactionsByImport(state, replacementImportId);

    // Write the import record through the input-typed view of the record so a plain (unbranded)
    // input object slots in without an unsafe cast (same technique as the field-rule migration).
    const importsDraft: Record<string, ImportInput> = state.imports;
    importsDraft[data.importId] = {
        id: data.importId,
        filename: data.fileName,
        transactionCount: data.transactions.length,
        createdAt: data.creationInstant,
        deletedAt: undefined
    };

    for (const tx of data.transactions) {
        const transaction: InsertTransactionInput["transaction"] = {
            id: tx.id,
            date: tx.date,
            description: tx.description,
            descriptionAliasId: undefined,
            notes: "",
            amount: tx.amount,
            originalAmount: undefined,
            accountId: tx.accountId,
            tagIds: [],
            statusId: tx.statusId,
            importId: data.importId,
            allocations: splits.get(tx.id) ?? {},
            creationInstant: data.creationInstant,
            importRowIndex: tx.importRowIndex,
            deletedAt: undefined
        };
        insertTransaction(state.transactions, {
            transaction,
            suspectedDuplicateOf: suspectedDuplicateLocation(state, tx.duplicateOf)
        });
    }

    // Apply the highest-precedence field rule to each freshly imported transaction. Description
    // aliases route through the P11 boundary inside this call, which needs the full VaultState.
    return applyFieldRulesToImport(state, {
        importId: data.importId,
        hasImportedSplit: (id) => splits.has(id)
    });
}
