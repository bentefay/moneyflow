import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Temporal } from "temporal-polyfill";
import { z } from "zod";

import type { ImportSession, PreviewTransaction } from "@/lib/import/types";

import { deleteDescriptionAliasedTransactionsByImport } from "./description-aliases";
import { commitImportBatch } from "./import-commit";
import { getActiveItems, iterateActivePublicTransactionRepresentations } from "./queries";
import type { ImportTemplateInput, Transaction, VaultState } from "./schema";

export interface PasteBatch {
    importId: string;
    fingerprint: string;
}
export interface PendingPaste {
    session: ImportSession;
    replacement?: PasteBatch;
}

const selection = z.object({
    templateId: z.string(),
    accountId: z.string(),
    signature: z.string()
});

// Container IDs change as the draft is materialized. Compare the actual user data.
function digest(value: unknown) {
    const canonical = JSON.stringify(value, (key, item: unknown) => {
        if (key === "$cid") return undefined;
        if (item && typeof item === "object" && !Array.isArray(item))
            return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
        return item;
    });
    return bytesToHex(sha256(utf8ToBytes(canonical)));
}

// A file import can edit the template independently. Never silently use changed mappings.
function signature(rows: string[][], template: ImportTemplateInput, currency: string) {
    const { formatting, columnMappings, duplicateDetection, oldTransactionFilter } = template;
    return digest([
        currency,
        formatting.hasHeaders ? rows[0] : rows[0].length,
        formatting,
        columnMappings,
        duplicateDetection,
        oldTransactionFilter
    ]);
}

/** Suppress exact repeats, including duplicates within the pasted table. Fuzzy matches still
 * follow the CSV pipeline's suspected-duplicate handling. */
export function newPasteRows(
    existing: Iterable<Transaction>,
    preview: PreviewTransaction[],
    accountId: string,
    replacing?: string
) {
    const seen = new Set<string>();
    for (const row of existing) {
        if (
            row.accountId === accountId &&
            !row.deletedAt &&
            (!replacing || row.importId !== replacing)
        )
            seen.add(JSON.stringify([row.date, row.amount, row.description ?? ""]));
    }
    return preview.filter((row) => {
        if (row.status !== "valid" && row.status !== "duplicate") return false;
        const key = JSON.stringify([row.date, row.amount, row.description]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function readSelection(value: string | undefined): unknown {
    if (!value) return null;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

export function pasteDefaults(state: VaultState, rows: string[][]) {
    const accounts = getActiveItems(state.accounts);
    const saved = selection.safeParse(readSelection(state.preferences.lastPaste));
    const template = saved.success ? state.importTemplates[saved.data.templateId] : undefined;
    const account = accounts.find((a) => a.id === saved.data?.accountId);
    if (
        saved.success &&
        account &&
        typeof template === "object" &&
        template &&
        !template.deletedAt &&
        saved.data.signature ===
            signature(rows, template, account.currency ?? state.preferences.defaultCurrency)
    ) {
        return { accounts, account, template };
    }
    return {
        accounts,
        account: accounts.length === 1 ? accounts[0] : undefined,
        template: undefined
    };
}

function fingerprint(state: VaultState, importId: string) {
    const rows = Array.from(
        iterateActivePublicTransactionRepresentations(state.transactions)
    ).filter((row) => row.importId === importId);
    return digest([state.imports[importId], rows.sort((a, b) => a.id.localeCompare(b.id))]);
}

export function commitPaste(
    state: VaultState,
    {
        session,
        replacement,
        preview
    }: { session: ImportSession; replacement?: PasteBatch; preview: PreviewTransaction[] }
) {
    const account = session.selectedAccountId
        ? state.accounts[session.selectedAccountId]
        : undefined;
    const template = session.templateId ? state.importTemplates[session.templateId] : undefined;
    const statuses = getActiveItems(state.statuses);
    const status = statuses.find((s) => s.isDefault) ?? statuses[0];
    if (
        !account ||
        typeof account === "string" ||
        account.deletedAt ||
        !status ||
        (session.templateId && (!template || typeof template === "string" || template.deletedAt))
    )
        return { error: "The account or template changed. Select it again." };
    if (replacement && fingerprint(state, replacement.importId) !== replacement.fingerprint)
        return {
            error: "This paste changed or was undone. Your transactions were left untouched."
        };
    const importId = crypto.randomUUID();
    const creationInstant = Temporal.Now.instant();
    if (replacement && preview.some((row) => row.status === "invalid"))
        return { error: "Correct invalid rows before replacing a paste." };
    const transactions = newPasteRows(
        iterateActivePublicTransactionRepresentations(state.transactions),
        preview,
        account.id,
        replacement?.importId
    ).map((tx) => ({
        id: crypto.randomUUID(),
        date: Temporal.PlainDate.from(tx.date),
        amount: tx.amount,
        description: tx.description,
        duplicateOf: tx.duplicateOf,
        importRowIndex: tx.rowIndex,
        accountId: account.id,
        statusId: status.id
    }));
    if (!transactions.length) return { error: "No new transactions to import." };
    const { formatting, columnMappings, duplicateDetection, oldTransactionFilter } = session.config;
    const templateId = session.templateId ?? crypto.randomUUID();
    const name = typeof template === "object" && template ? template.name : "Clipboard";
    const settings: ImportTemplateInput = {
        id: templateId,
        deletedAt: undefined,
        name,
        columnMappings,
        formatting,
        duplicateDetection,
        oldTransactionFilter: {
            ...oldTransactionFilter,
            cutoffDate: oldTransactionFilter.cutoffDate
                ? Temporal.PlainDate.from(oldTransactionFilter.cutoffDate)
                : undefined
        },
        lastUsedAt: typeof template === "object" ? template?.lastUsedAt : undefined
    };
    if (replacement) deleteDescriptionAliasedTransactionsByImport(state, replacement.importId);
    commitImportBatch(state, {
        importId,
        creationInstant,
        fileName: session.fileName,
        transactions
    });
    const templates: Record<string, ImportTemplateInput> = state.importTemplates;
    templates[templateId] = settings;
    state.preferences.lastPaste = JSON.stringify({
        templateId,
        accountId: account.id,
        signature: signature(
            session.rawRows,
            settings,
            account.currency ?? state.preferences.defaultCurrency
        )
    });
    return {
        count: transactions.length,
        batch: { importId, fingerprint: fingerprint(state, importId) },
        name
    };
}
