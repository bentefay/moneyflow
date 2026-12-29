"use client";

/**
 * Imports Page
 *
 * Lists all import batches with the ability to view details
 * and delete imports (along with their transactions).
 * The entire content area is a dropzone for quick file import.
 */

import { Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";

import {
    ACCEPTED_EXTENSIONS,
    type ImportData,
    ImportDropTarget,
    ImportsTable,
    StatementPicker,
    useImportFileTransfer
} from "@/components/features/import";
import { VaultPageHeader } from "@/components/features/VaultPageHeader";
import { Button } from "@/components/ui/button";
import { usePasteTransactions } from "@/hooks/use-paste-transactions";
import {
    useActiveImports,
    useActivePublicTransactionIdentities,
    useTransactionActions
} from "@/lib/crdt/context";
import type { Import as ImportRecord } from "@/lib/crdt/schema";
import { type ImportFileValidationError, validateImportFiles } from "@/lib/import/file-validation";

/**
 * Imports list page component.
 */
export default function ImportsPage() {
    const router = useRouter();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const pickerButtonRef = useRef<HTMLButtonElement>(null);
    const paste = usePasteTransactions();
    const [pasteState, setPasteState] = useState<"idle" | "reading" | "manual">("idle");
    const handlePasteClick = async (event: React.MouseEvent<HTMLButtonElement>) => {
        const button = event.currentTarget;
        setPasteState("reading");
        const text = await navigator.clipboard?.readText?.().catch(() => null);
        // A permission prompt can outlive this page or the active vault.
        if (!button.isConnected) return;
        setPasteState(text?.trim() && paste(text) ? "idle" : "manual");
    };
    const { stageImportFile } = useImportFileTransfer();
    const [validationError, setValidationError] = useState<ImportFileValidationError | null>(null);

    // Get all active imports from CRDT state
    const importsMap = useActiveImports();
    const transactionIdentities = useActivePublicTransactionIdentities();

    const liveLinkedTransactionCountByImportId = useMemo(() => {
        const counts = new Map<string, number>();

        for (const transaction of transactionIdentities) {
            if (!transaction.importId) continue;
            counts.set(transaction.importId, (counts.get(transaction.importId) ?? 0) + 1);
        }

        return counts;
    }, [transactionIdentities]);

    // Transaction actions for deleting transactions by import
    const { deleteTransactionsByImport } = useTransactionActions();

    // Convert CRDT map to array for the table
    const imports: ImportData[] = Object.values(importsMap)
        .filter(
            (imp): imp is ImportRecord & { $cid: string } =>
                typeof imp === "object" && imp !== null && !imp.deletedAt
        )
        .map((imp) => ({
            id: imp.id,
            filename: imp.filename,
            transactionCount: liveLinkedTransactionCountByImportId.get(imp.id) ?? 0,
            createdAt: imp.createdAt,
            deletedAt: imp.deletedAt
        }));

    // Delete the import record and every linked physical transaction in one history action.
    const handleDeleteImport = useCallback(
        (importId: string) => {
            deleteTransactionsByImport(importId);
        },
        [deleteTransactionsByImport]
    );

    const handleAcceptedFile = useCallback(
        (file: File) => {
            setValidationError(null);
            stageImportFile(file);
            router.push("/imports/new");
        },
        [router, stageImportFile]
    );

    const handleButtonClick = () => {
        fileInputRef.current?.click();
    };

    const handleInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        const result = await validateImportFiles(files);
        if (!result.ok) {
            setValidationError(result.error);
            pickerButtonRef.current?.focus();
            return;
        }
        handleAcceptedFile(result.file);
    };

    return (
        <ImportDropTarget
            ariaLabel="Imports list file drop target"
            className="flex h-full flex-col"
            onFileAccepted={handleAcceptedFile}
            onValidationError={setValidationError}
            testId="imports-import-drop-target"
            validationError={validationError}
        >
            {/* Hidden file input */}
            <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_EXTENSIONS.join(",")}
                onChange={handleInputChange}
                className="hidden"
            />

            <VaultPageHeader
                title="Imports"
                description="Drop a bank statement here or paste rows from a spreadsheet."
                action={
                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="outline"
                            className="min-h-[44px]"
                            aria-expanded={pasteState === "manual"}
                            disabled={pasteState === "reading"}
                            onClick={handlePasteClick}
                        >
                            <ClipboardPaste aria-hidden="true" />
                            Paste
                        </Button>
                        {imports.length > 0 && (
                            <Button
                                variant="brand"
                                ref={pickerButtonRef}
                                onClick={handleButtonClick}
                            >
                                <Upload aria-hidden="true" />
                                Import new file
                            </Button>
                        )}
                    </div>
                    <Link className="mr-4 ml-auto text-sm underline" href="/imports/new">
                        Open import wizard
                    </Link>
                    <Button ref={pickerButtonRef} onClick={handleButtonClick}>
                        <Upload className="mr-2 h-4 w-4" />
                        Import new file
                    </Button>
                </div>
            </div>

            {pasteState === "manual" && (
                <textarea
                    aria-label="Paste transactions"
                    ref={(node) => {
                        node?.focus();
                    }}
                    className="bg-background mx-3 mt-4 max-w-3xl rounded-lg border p-3 md:mx-6 md:text-sm"
                    placeholder="Press Ctrl+V or ⌘V here to paste spreadsheet rows or CSV"
                    onPaste={(event) => {
                        event.preventDefault();
                        paste(event.clipboardData.getData("text/plain"));
                    }}
                />
            )}
            {/* Imports table */}
            <div className="flex-1 overflow-auto px-3 py-6 md:px-6">
                <div className="max-w-3xl">
                    {imports.length === 0 ? (
                        <StatementPicker
                            label="Import new file"
                            ref={pickerButtonRef}
                            onClick={handleButtonClick}
                        />
                    ) : (
                        <ImportsTable imports={imports} onDeleteImport={handleDeleteImport} />
                    )}
                </div>
            </div>
        </ImportDropTarget>
    );
}
