"use client";

import { useRouter } from "next/navigation";
import { type RefObject, useCallback, useEffect, useState } from "react";

import { useImportFileTransfer } from "@/components/features/import";
import { useToast } from "@/components/ui/toast";
import { useReadPasteContext, useCommitPaste } from "@/lib/crdt/context";
import type { PendingPaste } from "@/lib/crdt/paste";
import { parseClipboard } from "@/lib/import/clipboard";

import { createImportSession, computeImportPreview } from "./use-import-state";

export function usePasteTransactions(grid?: RefObject<HTMLElement | null>) {
    const read = useReadPasteContext();
    const commit = useCommitPaste();
    const { stagePaste } = useImportFileTransfer();
    const router = useRouter();
    const { toast, dismiss } = useToast();
    const [notice, setNotice] = useState<string>();
    useEffect(
        () => () => {
            if (notice) dismiss(notice);
        },
        [notice, dismiss]
    );
    const configure = useCallback(
        (paste: PendingPaste) => {
            stagePaste(paste);
            router.push("/imports/new");
        },
        [router, stagePaste]
    );
    const paste = useCallback(
        (content: string) => {
            const parsed = parseClipboard(content);
            if (!parsed) {
                toast({
                    message:
                        "Paste a rectangular CSV or spreadsheet table up to 10 MB. Check quotes and column counts.",
                    type: "error"
                });
                return false;
            }
            const {
                account,
                accounts,
                template,
                existingTransactions,
                defaultCurrency,
                activePersonIds
            } = read(parsed.rows);
            const session = createImportSession(
                "",
                "Clipboard",
                accounts,
                template ? [template] : [],
                parsed
            );
            session.selectedAccountId = account?.id ?? null;
            if (grid && template && account) {
                const { previewTransactions, canImport, validationErrors } = computeImportPreview(
                    session,
                    accounts,
                    defaultCurrency,
                    existingTransactions.filter((row) => row.accountId === account.id),
                    activePersonIds
                );
                if (canImport && !validationErrors.length) {
                    try {
                        const result = commit({ session, preview: previewTransactions });
                        if (result.batch) {
                            setNotice(
                                toast({
                                    type: "success",
                                    message: `Imported ${result.count} using ${result.name}`,
                                    duration: 15000,
                                    action: {
                                        label: "Change template",
                                        onClick: () =>
                                            configure({ session, replacement: result.batch })
                                    }
                                })
                            );
                            return true;
                        }
                    } catch {
                        toast({
                            type: "error",
                            message: "Could not import the paste. Review before trying again."
                        });
                    }
                }
            }
            configure({ session });
            return true;
        },
        [commit, configure, read, grid, toast]
    );

    useEffect(() => {
        if (!grid) return;
        function handlePaste(event: ClipboardEvent) {
            const target = event.target;
            if (
                event.defaultPrevented ||
                !(target instanceof HTMLElement) ||
                target.isContentEditable ||
                target.closest(
                    'input,textarea,select,[role="textbox"],[role="combobox"],[contenteditable],[role="dialog"]'
                )
            )
                return;
            if (target !== document.body && !grid?.current?.contains(target)) return;
            const text = event.clipboardData?.getData("text/plain");
            if (!text) return;
            event.preventDefault();
            paste(text);
        }
        document.addEventListener("paste", handlePaste);
        return () => document.removeEventListener("paste", handlePaste);
    }, [paste, grid]);
    return paste;
}
