import { Temporal } from "temporal-polyfill";
import { it, expect } from "vitest";

import { createImportSession, computeImportPreview } from "@/hooks/use-import-state";
import { DEFAULT_ACCOUNT, initializeVaultDefaults } from "@/lib/crdt/defaults";
import { createVaultMirror } from "@/lib/crdt/mirror";
import { resolveDuplicateGroups } from "@/lib/crdt/mutations";
import { pasteDefaults, commitPaste, type PasteBatch } from "@/lib/crdt/paste";
import { getAllTransactions, getTransactionsWithDuplicates } from "@/lib/crdt/queries";
import type { AccountInput, VaultState } from "@/lib/crdt/schema";
import { parseClipboard } from "@/lib/import/clipboard";

function setup() {
    const { mirror } = createVaultMirror();
    mirror.setState((state: VaultState) => {
        initializeVaultDefaults(state);
    });
    const parsed = parseClipboard("Date,Description,Amount\n2026-07-25,First,12.00");
    if (!parsed) throw Error("fixture failed");
    const { accounts } = pasteDefaults(mirror.getState(), parsed.rows);
    const session = createImportSession("", "Clipboard", accounts, [], parsed);
    const preview = computeImportPreview(session, accounts, "USD", []).previewTransactions;
    function commit(replacement?: PasteBatch) {
        const results: ReturnType<typeof commitPaste>[] = [];
        mirror.setState((state: VaultState) => {
            results.push(commitPaste(state, { session, preview, replacement }));
        });
        return results[0];
    }
    return { mirror, session, commit };
}

it("remembers only a compatible template in the same vault and ignores CSV recency", () => {
    const { mirror, commit, session } = setup();
    const { batch } = commit();
    expect(batch).toBeDefined();
    const state = mirror.getState();
    const { template } = pasteDefaults(state, session.rawRows);
    expect(template?.name).toBe("Clipboard");
    expect(template?.lastUsedAt).toBeUndefined();
    expect(pasteDefaults(state, [["Date", "Amount", "Description"]]).template).toBeUndefined();
    expect(pasteDefaults(setup().mirror.getState(), session.rawRows).template).toBeUndefined();
    expect(state.preferences.lastPaste).not.toContain("First");
    expect(commit(batch).batch).toBeDefined();
    expect(getAllTransactions(mirror.getState().transactions)).toHaveLength(1);
    expect(commit(batch).error).toMatch(/changed/);
});

it("never doubles a previously committed paste", () => {
    const { mirror, commit } = setup();
    expect(commit().batch).toBeDefined();
    expect(commit().error).toBeDefined();
    expect(getAllTransactions(mirror.getState().transactions)).toHaveLength(1);
});

it("requires configuration for ambiguous accounts, removed templates and edited mappings", () => {
    const { mirror, commit, session } = setup();
    mirror.setState((state: VaultState) => {
        const accounts: Record<string, AccountInput> = state.accounts;
        accounts.other = { ...DEFAULT_ACCOUNT, id: "other", name: "Other" };
    });
    expect(pasteDefaults(mirror.getState(), session.rawRows).account).toBeUndefined();
    expect(commit().batch).toBeDefined();
    const saved = pasteDefaults(mirror.getState(), session.rawRows);
    expect(saved.account?.id).toBe(DEFAULT_ACCOUNT.id);
    const id = saved.template?.id;
    if (!id) throw Error("missing template");
    mirror.setState((state: VaultState) => {
        state.importTemplates[id].columnMappings["1"] = "memo";
    });
    expect(pasteDefaults(mirror.getState(), session.rawRows).template).toBeUndefined();
    mirror.setState((state: VaultState) => {
        state.importTemplates[id].columnMappings["1"] = "description";
        state.importTemplates[id].deletedAt = Temporal.Now.instant();
    });
    expect(pasteDefaults(mirror.getState(), session.rawRows).template).toBeUndefined();
});

it("preserves the original batch when a replacement fails validation", () => {
    const { commit, mirror, session } = setup();
    const { batch } = commit();
    if (!batch) throw Error("missing batch");
    const before = mirror.getState().preferences.lastPaste;
    session.selectedAccountId = "missing";
    expect(commit(batch).error).toBeDefined();
    expect(mirror.getState().preferences.lastPaste).toEqual(before);
    expect(getAllTransactions(mirror.getState().transactions).map((row) => row.importId)).toEqual([
        batch.importId
    ]);
});

it("keeps identical purchases within one statement and follows the template for overlaps", () => {
    const { mirror, session } = setup();
    const rows = [...session.rawRows, session.rawRows[1]];
    const { accounts } = pasteDefaults(mirror.getState(), rows);
    function importRows(cutoffDays: number) {
        const input = {
            ...session,
            fileId: crypto.randomUUID(),
            rawRows: rows,
            config: {
                ...session.config,
                oldTransactionFilter: { ...session.config.oldTransactionFilter, cutoffDays }
            }
        };
        const preview = computeImportPreview(
            input,
            accounts,
            "USD",
            getAllTransactions(mirror.getState().transactions)
        ).previewTransactions;
        mirror.setState((state: VaultState) => {
            commitPaste(state, { session: input, preview });
        });
        return getAllTransactions(mirror.getState().transactions);
    }
    expect(importRows(10)).toHaveLength(2);
    expect(importRows(0).flatMap((tx) => tx.suspectedDuplicates)).toHaveLength(0);
    expect(importRows(10).flatMap((tx) => tx.suspectedDuplicates)).toHaveLength(2);
});

it("selects the default account without an OFX account action for paste and CSV", () => {
    const { mirror, session } = setup();
    const { accounts } = pasteDefaults(mirror.getState(), session.rawRows);
    const csv = createImportSession("Date,Amount\n2026-07-25,12.00", "statement.csv", accounts, []);
    for (const input of [session, csv]) {
        expect(input.selectedAccountId).toBe(DEFAULT_ACCOUNT.id);
        expect(input.accountAction).toBeNull();
    }
});

it("resolves only the chosen nested copies and keeps their original", () => {
    const { mirror, session, commit } = setup();
    commit();
    const original = getAllTransactions(mirror.getState().transactions)[0];
    const { accounts } = pasteDefaults(mirror.getState(), session.rawRows);
    for (let i = 0; i < 3; i++) {
        const input = { ...session, fileId: crypto.randomUUID() };
        const preview = computeImportPreview(input, accounts, "USD", [
            original
        ]).previewTransactions;
        mirror.setState((state: VaultState) => {
            commitPaste(state, { session: input, preview });
        });
    }
    const parents = () => getTransactionsWithDuplicates(mirror.getState().transactions);
    const ids = parents()[0].suspectedDuplicates.map((copy) => copy.id);
    expect(ids).toHaveLength(3);
    const resolve = (action: "keep" | "delete", duplicateIds: string[]) =>
        mirror.setState((state: VaultState) => {
            resolveDuplicateGroups(
                state.transactions,
                [
                    {
                        parentLocation: {
                            transactionId: original.id,
                            date: original.date,
                            accountId: original.accountId
                        },
                        duplicateIds
                    }
                ],
                action
            );
        });
    resolve("delete", [ids[0]]);
    expect(parents()).toHaveLength(1);
    resolve("keep", ids);
    expect(parents()).toHaveLength(0);
    expect(
        getAllTransactions(mirror.getState().transactions)
            .map((tx) => tx.id)
            .sort()
    ).toEqual([original.id, ...ids.slice(1)].sort());
});
