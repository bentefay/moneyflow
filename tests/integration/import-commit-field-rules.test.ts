/**
 * Proves that the PRODUCTION import commit (`commitImportBatch`, invoked by the new-import page via
 * `useCommitImportBatch`) applies HS-007/P17A field rules end-to-end to a real imported batch.
 *
 * Before this package's wiring the import commit inserted transactions and applied nothing; these
 * tests exercise the exact updater the page runs and assert each field's rule is applied through its
 * mandated boundary (tags via `updateTransaction`, allocations EXCLUSIVELY via P16C, description
 * aliases EXCLUSIVELY via the P11 back-map).
 */

import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";

import { computeImportPreview, createImportSession } from "@/hooks/use-import-state";
import { DEFAULT_PERSON, initializeVaultDefaults } from "@/lib/crdt/defaults";
import { createDescriptionAlias } from "@/lib/crdt/description-aliases";
import { applyFieldRulesToImport, readActiveFieldRules } from "@/lib/crdt/field-rules";
import { commitImportBatch, type ImportBatchTransactionInput } from "@/lib/crdt/import-commit";
import { createVaultMirror } from "@/lib/crdt/mirror";
import {
    findTransactionInStore,
    insertTransaction,
    type TransactionLocation
} from "@/lib/crdt/mutations";
import { commitPaste, type PasteBatch, pasteDefaults } from "@/lib/crdt/paste";
import { getAllTransactions } from "@/lib/crdt/queries";
import {
    type FieldRuleInput,
    type PersonInput,
    type TransactionInput,
    type VaultState
} from "@/lib/crdt/schema";
import { asMinorUnits } from "@/lib/domain/currency";
import { parseClipboard } from "@/lib/import/clipboard";
import { personPercentField } from "@/lib/import/person-percent";
import { asPercentage } from "@/types";

const ACCOUNT = "account-1";
const DATE = Temporal.PlainDate.from("2026-07-25");
const CREATION = Temporal.Instant.from("2026-07-25T00:00:00Z");
const DESCRIPTION = "COFFEE SHOP 123";
const IMPORT_ID = "import-1";

function locationOf(transactionId: string, date: Temporal.PlainDate = DATE): TransactionLocation {
    return { accountId: ACCOUNT, date, transactionId };
}

function importRow(
    overrides: Partial<ImportBatchTransactionInput> & { readonly id: string }
): ImportBatchTransactionInput {
    return {
        date: DATE,
        description: DESCRIPTION,
        amount: asMinorUnits(-450),
        accountId: ACCOUNT,
        statusId: "status-1",
        importRowIndex: 0,
        duplicateOf: null,
        ...overrides
    };
}

function putFieldRule(state: VaultState, input: FieldRuleInput): void {
    const draft: Record<string, FieldRuleInput> = state.fieldRules;
    draft[input.id] = input;
}

function ruleInput(
    overrides: Partial<FieldRuleInput> & Pick<FieldRuleInput, "id" | "field" | "descriptionText">
): FieldRuleInput {
    return {
        accountId: undefined,
        amount: undefined,
        aliasId: undefined,
        tagMode: undefined,
        tagIds: [],
        allocations: {},
        reachKind: undefined,
        reachFromDate: undefined,
        reachTransactionIds: undefined,
        createdAtEpochMs: 0,
        deletedAtEpochMs: undefined,
        // Legacy wire shape: no output list, so the rule has exactly the one output `field` names.
        outputFields: [],
        ...overrides
    };
}

function manualTxInput(id: string): TransactionInput {
    return {
        id,
        date: DATE,
        description: DESCRIPTION,
        descriptionAliasId: undefined,
        notes: "",
        amount: asMinorUnits(-450),
        originalAmount: undefined,
        accountId: ACCOUNT,
        tagIds: [],
        statusId: "status-1",
        importId: undefined,
        allocations: {},
        creationInstant: CREATION,
        importRowIndex: undefined,
        suspectedDuplicates: [],
        deletedAt: undefined
    };
}

function explicitAllocations(
    allocations: Readonly<Record<string, unknown>> | undefined
): Record<string, number> {
    const explicit: Record<string, number> = {};
    for (const [personId, value] of Object.entries(allocations ?? {})) {
        if (personId !== "$cid" && typeof value === "number") explicit[personId] = value;
    }
    return explicit;
}

describe("production import commit applies field rules", () => {
    it("applies the highest-precedence tag rule to every imported transaction", () => {
        const vault = createVaultMirror();
        vault.mirror.setState((state: VaultState) => {
            putFieldRule(
                state,
                ruleInput({
                    id: "r-generic",
                    field: "tags",
                    descriptionText: DESCRIPTION,
                    tagMode: "set",
                    tagIds: ["generic"]
                })
            );
            putFieldRule(
                state,
                ruleInput({
                    id: "r-account",
                    field: "tags",
                    descriptionText: DESCRIPTION,
                    accountId: ACCOUNT,
                    tagMode: "set",
                    tagIds: ["specific"]
                })
            );
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [importRow({ id: "t-imp" })]
            });
        });

        const applied = findTransactionInStore(
            vault.mirror.getState().transactions,
            locationOf("t-imp")
        );
        expect([...(applied?.tagIds ?? [])]).toEqual(["specific"]);
        // The import record was created by the same commit.
        expect(vault.mirror.getState().imports[IMPORT_ID]).toBeDefined();
    });

    it("sets a description alias through the P11 back-map on import", () => {
        const vault = createVaultMirror();
        vault.mirror.setState((state: VaultState) => {
            const created = createDescriptionAlias(state, {
                aliasId: "alias-coffee",
                name: "Coffee"
            });
            if (!created.ok) throw new Error("alias seed failed");
            putFieldRule(
                state,
                ruleInput({
                    id: "r-alias",
                    field: "descriptionAlias",
                    descriptionText: DESCRIPTION,
                    aliasId: "alias-coffee"
                })
            );
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [importRow({ id: "t-alias" })]
            });
        });

        const state = vault.mirror.getState();
        const applied = findTransactionInStore(state.transactions, locationOf("t-alias"));
        expect(applied?.descriptionAliasId).toBe("alias-coffee");
        // Proves the P11 reverse map (alias -> transaction) was updated, not just the forward field.
        const alias = state.descriptionAliases["alias-coffee"];
        expect(typeof alias === "object" ? alias?.transactionIds["t-alias"] : undefined).toBe(true);
    });

    it("replaces allocations exclusively through the P16C complete set on import", () => {
        const vault = createVaultMirror();
        vault.mirror.setState((state: VaultState) => {
            putFieldRule(
                state,
                ruleInput({
                    id: "r-alloc",
                    field: "allocation",
                    descriptionText: DESCRIPTION,
                    allocations: { "person-a": asPercentage(60), "person-b": asPercentage(40) }
                })
            );
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [importRow({ id: "t-alloc" })]
            });
        });

        const applied = findTransactionInStore(
            vault.mirror.getState().transactions,
            locationOf("t-alloc")
        );
        expect(explicitAllocations(applied?.allocations)).toEqual({
            "person-a": 60,
            "person-b": 40
        });
    });

    it("preserves imported splits on rows and duplicates while applying other rule outputs", () => {
        const { mirror } = createVaultMirror();
        const split = { alex: 37.5, sam: 62.5 };
        mirror.setState((state: VaultState) => {
            const people: Record<string, PersonInput> = state.people;
            people.alex = { ...DEFAULT_PERSON, id: "alex", name: "Alex" };
            people.sam = { ...DEFAULT_PERSON, id: "sam", name: "Sam" };
            insertTransaction(state.transactions, { transaction: manualTxInput("parent") });
            putFieldRule(
                state,
                ruleInput({
                    id: "r-split",
                    field: "tags",
                    outputFields: ["tags", "allocation"],
                    descriptionText: DESCRIPTION,
                    tagMode: "set",
                    tagIds: ["coffee"],
                    allocations: { alex: asPercentage(100) }
                })
            );
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [
                    importRow({ id: "mapped", allocations: split }),
                    importRow({ id: "zero", allocations: { alex: 0 } }),
                    importRow({ id: "blank" }),
                    importRow({ id: "duplicate", allocations: split, duplicateOf: "parent" })
                ]
            });
        });
        const store = mirror.getState().transactions;
        const mapped = findTransactionInStore(store, locationOf("mapped"));
        expect(explicitAllocations(mapped?.allocations)).toEqual(split);
        expect(mapped?.tagIds).toEqual(["coffee"]);
        expect(
            explicitAllocations(findTransactionInStore(store, locationOf("zero"))?.allocations)
        ).toEqual({});
        expect(
            explicitAllocations(findTransactionInStore(store, locationOf("blank"))?.allocations)
        ).toEqual({ alex: 100 });
        const parent = getAllTransactions(store).find((tx) => tx.id === "parent");
        expect(explicitAllocations(parent?.allocations)).toEqual({});
        expect(explicitAllocations(parent?.suspectedDuplicates[0]?.allocations)).toEqual(split);
    });

    it("persists the percentages confirmed in the clipboard preview", () => {
        const { mirror } = createVaultMirror();
        mirror.setState((state: VaultState) => {
            initializeVaultDefaults(state);
        });
        const parsed = parseClipboard("Date,Description,Amount,Me %\n2026-07-25,Coffee,12.00,75%");
        if (!parsed) throw Error("fixture failed");
        const { accounts } = pasteDefaults(mirror.getState(), parsed.rows);
        const initial = createImportSession("", "Clipboard", accounts, [], parsed);
        const session = {
            ...initial,
            config: {
                ...initial.config,
                columnMappings: {
                    ...initial.config.columnMappings,
                    "3": personPercentField(DEFAULT_PERSON.id)
                }
            }
        };
        const split = { [DEFAULT_PERSON.id]: 75 };
        const preview = computeImportPreview(
            session,
            accounts,
            "USD",
            [],
            new Set([DEFAULT_PERSON.id])
        ).previewTransactions;
        const batches: PasteBatch[] = [];
        mirror.setState((state: VaultState) => {
            const result = commitPaste(state, { session, preview });
            if (result.batch) batches.push(result.batch);
        });
        expect(batches).toHaveLength(1);
        const [saved] = getAllTransactions(mirror.getState().transactions);
        expect(explicitAllocations(saved?.allocations)).toEqual(split);

        // A stale person mapping on a later row must not erase or partially replace a paste.
        mirror.setState((state: VaultState) => {
            const stale = preview.map((tx) => ({ ...tx, allocations: { removed: 50 } }));
            const result = commitPaste(state, {
                session,
                preview: [...preview, ...stale],
                replacement: batches[0]
            });
            expect(result.error).toMatch(/person/);
        });
        expect(getAllTransactions(mirror.getState().transactions).map((tx) => tx.id)).toEqual([
            saved.id
        ]);
    });

    it("applies every output of a grouped rule through each field's boundary on import", () => {
        const vault = createVaultMirror();
        vault.mirror.setState((state: VaultState) => {
            const created = createDescriptionAlias(state, {
                aliasId: "alias-coffee",
                name: "Coffee"
            });
            if (!created.ok) throw new Error("alias seed failed");
            putFieldRule(
                state,
                ruleInput({
                    id: "r-grouped",
                    field: "descriptionAlias",
                    outputFields: ["descriptionAlias", "tags", "allocation"],
                    descriptionText: DESCRIPTION,
                    aliasId: "alias-coffee",
                    tagMode: "set",
                    tagIds: ["coffee"],
                    allocations: { "person-a": asPercentage(60), "person-b": asPercentage(40) }
                })
            );
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [importRow({ id: "t-grouped" })]
            });
        });

        const state = vault.mirror.getState();
        const applied = findTransactionInStore(state.transactions, locationOf("t-grouped"));
        expect(applied?.descriptionAliasId).toBe("alias-coffee");
        const alias = state.descriptionAliases["alias-coffee"];
        expect(typeof alias === "object" ? alias?.transactionIds["t-grouped"] : undefined).toBe(
            true
        );
        expect([...(applied?.tagIds ?? [])]).toEqual(["coffee"]);
        expect(explicitAllocations(applied?.allocations)).toEqual({
            "person-a": 60,
            "person-b": 40
        });
    });

    it("treats a grouped rule with one invalid output as undecodable as a whole", () => {
        // Validation is per rule, not per output: one invalid allocation set makes the record
        // undecodable, so its valid tags output does not apply either.
        const vault = createVaultMirror();
        vault.mirror.setState((state: VaultState) => {
            putFieldRule(
                state,
                ruleInput({
                    id: "r-grouped-invalid",
                    field: "tags",
                    outputFields: ["tags", "allocation"],
                    descriptionText: DESCRIPTION,
                    tagMode: "set",
                    tagIds: ["coffee"],
                    allocations: { "person-a": asPercentage(Number.NaN) }
                })
            );
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [importRow({ id: "t-invalid" })]
            });
        });

        const state = vault.mirror.getState();
        expect(readActiveFieldRules(state)).toEqual([]);
        const applied = findTransactionInStore(state.transactions, locationOf("t-invalid"));
        expect([...(applied?.tagIds ?? [])]).toEqual([]);
    });

    it("rejects an invalid complete allocation set with zero mutation", () => {
        const vault = createVaultMirror();
        vault.mirror.setState((state: VaultState) => {
            putFieldRule(
                state,
                ruleInput({
                    id: "r-invalid",
                    field: "allocation",
                    descriptionText: DESCRIPTION,
                    // Not a percentage: must be rejected at decode, never normalised.
                    allocations: { "person-a": asPercentage(Number.NaN) }
                })
            );
            // The malformed rule never becomes active.
            expect(readActiveFieldRules(state)).toHaveLength(0);
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [importRow({ id: "t-invalid" })]
            });
        });

        const applied = findTransactionInStore(
            vault.mirror.getState().transactions,
            locationOf("t-invalid")
        );
        // The imported transaction keeps its inserted (empty) allocation set — no bypass, no clamp.
        expect(explicitAllocations(applied?.allocations)).toEqual({});
    });

    it("re-running rule application over the same import converges (idempotent)", () => {
        const vault = createVaultMirror();
        vault.mirror.setState((state: VaultState) => {
            putFieldRule(
                state,
                ruleInput({
                    id: "r-tags",
                    field: "tags",
                    descriptionText: DESCRIPTION,
                    tagMode: "set",
                    tagIds: ["coffee"]
                })
            );
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [importRow({ id: "t-imp" })]
            });
        });
        // Apply again over the committed batch: state must not drift.
        vault.mirror.setState((state: VaultState) => {
            applyFieldRulesToImport(state, { importId: IMPORT_ID });
        });

        const applied = findTransactionInStore(
            vault.mirror.getState().transactions,
            locationOf("t-imp")
        );
        expect([...(applied?.tagIds ?? [])]).toEqual(["coffee"]);
    });

    it("does not apply an import-scoped commit to a pre-existing manual transaction", () => {
        const vault = createVaultMirror();
        vault.mirror.setState((state: VaultState) => {
            // Manual row (importId == null) matching the same description, present before the import.
            insertTransaction(state.transactions, { transaction: manualTxInput("t-manual") });
            const created = createDescriptionAlias(state, {
                aliasId: "alias-coffee",
                name: "Coffee"
            });
            if (!created.ok) throw new Error("alias seed failed");
            putFieldRule(
                state,
                ruleInput({
                    id: "r-alias",
                    field: "descriptionAlias",
                    descriptionText: DESCRIPTION,
                    aliasId: "alias-coffee"
                })
            );
            commitImportBatch(state, {
                importId: IMPORT_ID,
                fileName: "coffee.csv",
                creationInstant: CREATION,
                transactions: [importRow({ id: "t-imp" })]
            });
        });

        const state = vault.mirror.getState();
        // The imported row received the alias; the manual row was outside the committed batch.
        expect(
            findTransactionInStore(state.transactions, locationOf("t-imp"))?.descriptionAliasId
        ).toBe("alias-coffee");
        expect(
            findTransactionInStore(state.transactions, locationOf("t-manual"))?.descriptionAliasId
        ).toBeUndefined();
    });
});
