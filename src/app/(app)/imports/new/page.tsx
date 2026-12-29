"use client";

/**
 * New Import Page
 *
 * Page for importing transactions from CSV/OFX files.
 * Uses the new ImportPanel with tabbed configuration.
 */

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { useImportFileTransfer } from "@/components/features/import/ImportFileTransferProvider";
import {
    type ImportContext,
    ImportPanel,
    type ImportTransactionData
} from "@/components/features/import/ImportPanel";
import { VaultPageHeader } from "@/components/features/VaultPageHeader";
import {
    useActiveAccounts,
    useActiveStatuses,
    useActiveTransactions,
    useCommitImportBatch,
    useImportTemplates,
    useVaultAction,
    useVaultPreferences
} from "@/lib/crdt/context";
import { DEFAULT_CURRENCY } from "@/lib/crdt/defaults";
import type {
    Account,
    ImportTemplateInput,
    ImportTemplate as ImportTemplateRecord,
    Status
} from "@/lib/crdt/schema";
import { asMinorUnits } from "@/lib/domain/currency";
import type { ImportConfig } from "@/lib/import/types";

/** Generate unique ID */
function generateId(): string {
    return crypto.randomUUID();
}

/**
 * New import page component.
 */
export default function NewImportPage() {
    const router = useRouter();
    const { consumeImportFile, pendingImportFile } = useImportFileTransfer();
    const [initialTransfer] = useState(() => pendingImportFile);
    const initialFile = initialTransfer?.file ?? null;

    useEffect(() => {
        if (initialTransfer) consumeImportFile(initialTransfer.id);
    }, [consumeImportFile, initialTransfer]);

    // Get data from vault
    const paste = initialTransfer?.paste;
    const transactions = useActiveTransactions();
    const accounts = useActiveAccounts();
    const statuses = useActiveStatuses();
    const importTemplates = useImportTemplates();
    const preferences = useVaultPreferences();

    // Default currency
    const defaultCurrency = preferences?.defaultCurrency ?? DEFAULT_CURRENCY;

    // Get default status ID (first status marked as default, or first status)
    const defaultStatusId = useMemo(() => {
        const defaultStatus = Object.values(statuses).find(
            (s): s is Status & { $cid: string } => typeof s === "object" && s.isDefault
        );
        return defaultStatus?.id ?? Object.keys(statuses)[0] ?? "";
    }, [statuses]);

    // Actions
    const addImportTemplate = useVaultAction((state, data: ImportTemplateInput) => {
        const templates: Record<string, ImportTemplateInput> = state.importTemplates;
        templates[data.id] = data;
    });

    const updateImportTemplate = useVaultAction(
        (state, data: { id: string; config: ImportConfig; fileType: "csv" | "ofx" }) => {
            const template = state.importTemplates[data.id];
            if (template && typeof template === "object") {
                // Only update column mappings for CSV files (OFX has fixed mappings)
                if (data.fileType === "csv") {
                    template.columnMappings = data.config
                        .columnMappings as unknown as (typeof template)["columnMappings"];
                    // Update all formatting for CSV
                    template.formatting = data.config
                        .formatting as unknown as (typeof template)["formatting"];
                } else {
                    // For OFX, only update collapseWhitespace
                    template.formatting.collapseWhitespace =
                        data.config.formatting.collapseWhitespace;
                }
                template.duplicateDetection = data.config
                    .duplicateDetection as unknown as (typeof template)["duplicateDetection"];
                template.oldTransactionFilter = data.config
                    .oldTransactionFilter as unknown as (typeof template)["oldTransactionFilter"];
                template.lastUsedAt = Temporal.Now.instant();
            }
        },
        [],
        "import"
    );

    const deleteImportTemplate = useVaultAction((state, id: string) => {
        const template = state.importTemplates[id];
        if (template && typeof template === "object") {
            template.deletedAt = Temporal.Now.instant();
        }
    });

    // Account actions for OFX import
    const createAccount = useVaultAction(
        (
            state,
            data: {
                id: string;
                name: string;
                accountNumber: string;
                currency: string;
            }
        ) => {
            state.accounts[data.id] = {
                id: data.id,
                name: data.name,
                accountNumber: data.accountNumber,
                currency: data.currency
            } as unknown as (typeof state.accounts)[string];
        }
    );

    const updateAccountNumber = useVaultAction(
        (state, data: { accountId: string; accountNumber: string }) => {
            const account = state.accounts[data.accountId];
            if (account && typeof account === "object") {
                account.accountNumber = data.accountNumber;
            }
        }
    );

    // Create import batch, insert transactions, and apply active field rules (HS-007/P17A) — all in
    // one grouped, undoable vault action on the full VaultState.
    const commitImportBatch = useCommitImportBatch();

    // Get existing transactions - already filtered for active only
    const existingTransactions = paste?.replacement
        ? transactions.filter((tx) => tx.importId !== paste.replacement?.importId)
        : transactions;

    // Convert CRDT accounts to array
    const accountsList = useMemo(() => {
        return Object.values(accounts).filter(
            (a): a is Account => typeof a === "object" && a !== null && !a.deletedAt
        );
    }, [accounts]);

    // Convert CRDT templates to array
    const templatesList = useMemo(() => {
        return Object.values(importTemplates).filter(
            (t): t is ImportTemplateRecord => typeof t === "object" && t !== null && !t.deletedAt
        );
    }, [importTemplates]);

    // Handle creating transactions from import
    const handleCreateTransactions = useCallback(
        (
            transactionData: ImportTransactionData[],
            fileName: string,
            context: ImportContext
        ): string | { error: string } => {
            const importId = generateId();

            // Handle account action first (create or update account)
            let accountIdToUse = transactionData[0]?.accountId;

            if (context.accountAction?.type === "create-new") {
                // Create new account with detected ID
                const newAccountId = generateId();
                createAccount({
                    id: newAccountId,
                    name: context.accountAction.accountName,
                    accountNumber: context.accountAction.accountNumber,
                    currency: defaultCurrency
                });
                accountIdToUse = newAccountId;
            } else if (context.accountAction?.type === "apply-id") {
                // Update existing account with detected ID
                updateAccountNumber({
                    accountId: context.accountAction.accountId,
                    accountNumber: context.accountAction.accountNumber
                });
            }

            // Map import data to full transaction records with row indices
            const creationInstant = Temporal.Now.instant();
            const transactionsToCreate = transactionData.map((tx, index) => ({
                id: generateId(),
                date: Temporal.PlainDate.from(tx.date),
                description: tx.description,
                amount: asMinorUnits(tx.amount),
                accountId: accountIdToUse ?? tx.accountId,
                statusId: defaultStatusId,
                importRowIndex: index,
                allocations: tx.allocations,
                duplicateOf: tx.duplicateOf
            }));

            // Create import batch, insert all transactions, and apply field rules in one action
            const result = commitImportBatch({
                importId,
                fileName,
                creationInstant,
                transactions: transactionsToCreate
            });

            if (result && "error" in result) return result;
            return importId;
        },
        [commitImportBatch, createAccount, updateAccountNumber, defaultStatusId, defaultCurrency]
    );

    // Handle import complete - navigate to transactions
    const handleImportComplete = useCallback(() => {
        router.push("/transactions");
    }, [router]);

    // Handle cancel - navigate back to imports list
    const handleCancel = useCallback(() => {
        router.push(initialTransfer?.sourcePath ?? "/imports");
    }, [initialTransfer, router]);

    // Handle save template (with config from ImportPanel)
    // For OFX files, we don't save column mappings or CSV-specific formatting (they're fixed/irrelevant)
    const handleSaveTemplate = useCallback(
        (name: string, config: ImportConfig, fileType: "csv" | "ofx") => {
            const id = generateId();
            addImportTemplate({
                id,
                name,
                // Only save column mappings for CSV files
                columnMappings: fileType === "csv" ? config.columnMappings : {},
                // For OFX, only save collapseWhitespace; for CSV, save all formatting
                formatting:
                    fileType === "csv"
                        ? config.formatting
                        : {
                              hasHeaders: true, // default
                              thousandSeparator: ",", // default
                              decimalSeparator: ".", // default
                              dateFormat: "yyyy-MM-dd", // default
                              collapseWhitespace: config.formatting.collapseWhitespace
                          },
                duplicateDetection: config.duplicateDetection,
                oldTransactionFilter: {
                    ...config.oldTransactionFilter,
                    cutoffDate: config.oldTransactionFilter.cutoffDate
                        ? Temporal.PlainDate.from(config.oldTransactionFilter.cutoffDate)
                        : undefined
                },
                deletedAt: undefined,
                lastUsedAt: paste ? undefined : Temporal.Now.instant()
            });
            return id;
        },
        [addImportTemplate, paste]
    );

    // Handle update template (for auto-update on import)
    // For OFX files, we don't update column mappings (they're fixed)
    const handleUpdateTemplate = useCallback(
        (templateId: string, config: ImportConfig, fileType: "csv" | "ofx") => {
            updateImportTemplate({ id: templateId, config, fileType });
        },
        [updateImportTemplate]
    );

    // Handle delete template
    const handleDeleteTemplate = useCallback(
        (templateId: string) => {
            deleteImportTemplate(templateId);
        },
        [deleteImportTemplate]
    );

    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
            <VaultPageHeader
                title="Import Transactions"
                description={
                    paste?.replacement
                        ? "Confirm to replace only this pasted batch. Cancel keeps the original transactions."
                        : paste
                          ? "Review the pasted rows and choose your import settings."
                          : "Review your statement and check the destination account before importing."
                }
            />
            <ImportPanel
                className="min-w-0 flex-1 px-3 py-4 md:px-6 md:pb-6 lg:min-h-0"
                existingTransactions={existingTransactions}
                accounts={accountsList}
                templates={templatesList}
                defaultCurrency={defaultCurrency}
                paste={paste}
                initialFile={initialFile}
                onCreateTransactions={handleCreateTransactions}
                onImportComplete={handleImportComplete}
                onCancel={handleCancel}
                onSaveTemplate={handleSaveTemplate}
                onUpdateTemplate={handleUpdateTemplate}
                onDeleteTemplate={handleDeleteTemplate}
            />
        </div>
    );
}
