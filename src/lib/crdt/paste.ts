import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Temporal } from "temporal-polyfill";
import { z } from "zod";

import type { ImportSession, PreviewTransaction } from "@/lib/import/types";

import { commitImportBatch } from "./import-commit";
import { getActiveItems, iterateActivePublicTransactionRepresentations } from "./queries";
import type { ImportTemplateInput, VaultState } from "./schema";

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
    // Replaying confirmation is different from two real purchases with the same values.
    // Guard the session identity, leaving all row decisions to the shared CSV preview.
    const importId = replacement ? crypto.randomUUID() : session.fileId;
    if (state.imports[importId]) return { error: "This paste has already been imported." };
    const creationInstant = Temporal.Now.instant();
    if (replacement && preview.some((row) => row.status === "invalid"))
        return { error: "Correct invalid rows before replacing a paste." };
    const transactions = preview
        .filter((tx) => tx.status === "valid" || tx.status === "duplicate")
        .map((tx) => ({
            id: crypto.randomUUID(),
            date: Temporal.PlainDate.from(tx.date),
            amount: tx.amount,
            allocations: tx.allocations,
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
    const result = commitImportBatch(
        state,
        {
            importId,
            creationInstant,
            fileName: session.fileName,
            transactions
        },
        replacement?.importId
    );
    if ("error" in result) return { error: result.error };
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
