"use client";

/**
 * Bulk Edit Toolbar
 *
 * Floating toolbar that appears when multiple transactions are selected.
 * Allows bulk operations like editing tags, status, notes, amount, or deleting.
 * Includes progress indicator for large bulk operations.
 */

import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

import { ShortcutTooltip } from "@/components/features/commands";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TRANSACTION_COMMANDS } from "@/lib/commands";
import { cn } from "@/lib/utils";

import type { BulkTagEdit } from "./bulk-tag-edit";
import type { FilterOption } from "./filters/MultiSelectFilter";

export interface BulkEditProgress {
    current: number;
    total: number;
    operation: string;
}

export interface BulkEditToolbarProps {
    /** Number of selected transactions */
    selectedCount: number;
    /** Callback to clear selection */
    onClearSelection: () => void;
    /** Callback to delete selected transactions */
    onDelete?: () => void;
    /** Callback to set tags on selected transactions */
    onSetTags?: (edit: BulkTagEdit) => void;
    /** Duplicate review controls for the current row selection. */
    duplicateActions?: ReactNode;
    /** Callback to set status on selected transactions */
    onSetStatus?: (statusId: string) => void;
    /** Callback to set account on selected transactions */
    onSetAccount?: (accountId: string) => void;
    /** Callback to set notes on selected transactions */
    onSetNotes?: (notes: string) => void;
    /** Callback to set amount on selected transactions */
    onSetAmount?: (amount: number) => void;
    /** Available tags for bulk edit */
    availableTags?: FilterOption[];
    /** Available statuses for bulk edit */
    availableStatuses?: FilterOption[];
    /** Available accounts for bulk edit */
    availableAccounts?: FilterOption[];
    /** Progress of current bulk operation */
    progress?: BulkEditProgress | null;
    /** Additional CSS classes */
    className?: string;
}

type ActiveDropdown = "tags" | "status" | "account" | "notes" | "amount" | null;

/**
 * Progress bar component for bulk operations.
 */
function ProgressBar({ progress }: { progress: BulkEditProgress }) {
    const percentage = Math.round((progress.current / progress.total) * 100);

    return (
        <div className="flex items-center gap-3" data-testid="bulk-progress">
            <div className="bg-muted h-2 w-24 overflow-hidden rounded-full">
                <div
                    className="bg-primary h-full transition-all duration-150"
                    style={{ width: `${percentage}%` }}
                />
            </div>
            <span className="text-muted-foreground text-xs">
                {progress.current}/{progress.total}
            </span>
        </div>
    );
}

const tagEditHints = {
    add: "Keep existing tags and add the checked tags.",
    remove: "Remove only the checked tags.",
    replace: "Replace all existing tags with the checked tags.",
    clear: "Remove all tags from every selected transaction."
} satisfies Record<BulkTagEdit["kind"], string>;

function BulkTagPanel({
    id,
    tags,
    apply,
    close
}: {
    id: string;
    tags: readonly FilterOption[];
    apply: (edit: BulkTagEdit) => void;
    close: () => void;
}) {
    const [mode, setMode] = useState<BulkTagEdit["kind"]>("add");
    const [checked, setChecked] = useState<readonly string[]>([]);
    // Tags can disappear through sync while this menu is open.
    const tagIds = tags.filter((tag) => checked.includes(tag.id)).map((tag) => tag.id);
    return (
        <div
            role="group"
            aria-label="Edit tags"
            className="bg-popover absolute bottom-full left-0 mb-2 w-80 max-w-full space-y-3 rounded-lg border p-3 text-sm shadow-lg"
            id={id}
        >
            {tags.length === 0 ? (
                <p>Create a tag on the Tags page or in a transaction’s Tags cell first.</p>
            ) : (
                <>
                    <div
                        role="group"
                        aria-label="Tag action"
                        className="bg-muted flex rounded-md p-1"
                    >
                        {(["add", "remove", "replace", "clear"] as const).map((kind) => (
                            <button
                                key={kind}
                                type="button"
                                aria-pressed={mode === kind}
                                className="hover:bg-background/60 aria-pressed:bg-background flex-1 rounded px-1 py-1 capitalize aria-pressed:shadow-sm"
                                onClick={() => setMode(kind)}
                            >
                                {kind}
                            </button>
                        ))}
                    </div>
                    <p className="text-muted-foreground text-xs">{tagEditHints[mode]}</p>
                    {mode !== "clear" && (
                        <div className="max-h-[min(35dvh,16rem)] overflow-y-auto">
                            {tags.map((tag) => (
                                <label
                                    key={tag.id}
                                    className="hover:bg-accent flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 select-none"
                                >
                                    <input
                                        type="checkbox"
                                        className="accent-primary size-4 shrink-0"
                                        checked={checked.includes(tag.id)}
                                        onChange={(event) => {
                                            const selected = event.currentTarget.checked;
                                            setChecked((current) =>
                                                selected
                                                    ? [...current, tag.id]
                                                    : current.filter((id) => id !== tag.id)
                                            );
                                        }}
                                    />
                                    <span className="truncate">{tag.label}</span>
                                </label>
                            ))}
                        </div>
                    )}
                    <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" variant="ghost" onClick={close}>
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={mode === "clear" ? "destructive" : "default"}
                            disabled={mode !== "clear" && tagIds.length === 0}
                            onClick={() => {
                                apply(
                                    mode === "clear" ? { kind: "clear" } : { kind: mode, tagIds }
                                );
                                close();
                            }}
                        >
                            {mode === "clear" ? "Clear all tags" : "Apply"}
                        </Button>
                    </div>
                </>
            )}
        </div>
    );
}

/**
 * Bulk edit toolbar component.
 */
export function BulkEditToolbar({
    selectedCount,
    onClearSelection,
    onDelete,
    onSetTags,
    duplicateActions,
    onSetStatus,
    onSetAccount,
    onSetNotes,
    onSetAmount,
    availableTags = [],
    availableStatuses = [],
    availableAccounts = [],
    progress,
    className
}: BulkEditToolbarProps) {
    const [activeDropdown, setActiveDropdown] = useState<ActiveDropdown>(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [notesValue, setNotesValue] = useState("");
    const [amountValue, setAmountValue] = useState("");
    const notesInputRef = useRef<HTMLInputElement>(null);
    const amountInputRef = useRef<HTMLInputElement>(null);
    const toolbarRef = useRef<HTMLDivElement>(null);
    const panelIdPrefix = useId();

    // Focus input when dropdown opens
    useEffect(() => {
        if (activeDropdown === "notes" && notesInputRef.current) {
            notesInputRef.current.focus();
        }
        if (activeDropdown === "amount" && amountInputRef.current) {
            amountInputRef.current.focus();
        }
    }, [activeDropdown]);

    const dismiss = useCallback(() => {
        setActiveDropdown(null);
        setConfirmDelete(false);
        setNotesValue("");
        setAmountValue("");
    }, []);

    // Handle Escape key to close dropdown
    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === "Escape") dismiss();
        },
        [dismiss]
    );

    // Escape anywhere, and any click outside the toolbar, closes the open panel. Without this the
    // Tags/Status/Account menus could only be dismissed by re-clicking their own trigger.
    useEffect(() => {
        if (activeDropdown == null) return;

        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === "Escape") dismiss();
        };
        const handleClickOutside = (e: MouseEvent) => {
            if (
                e.target instanceof Node &&
                toolbarRef.current &&
                !toolbarRef.current.contains(e.target)
            ) {
                dismiss();
            }
        };

        document.addEventListener("keydown", handleEscape);
        document.addEventListener("mousedown", handleClickOutside);
        return () => {
            document.removeEventListener("keydown", handleEscape);
            document.removeEventListener("mousedown", handleClickOutside);
        };
    }, [activeDropdown, dismiss]);

    if (selectedCount === 0) {
        return null;
    }

    const handleDelete = () => {
        if (confirmDelete) {
            onDelete?.();
            setConfirmDelete(false);
        } else {
            setConfirmDelete(true);
        }
    };

    const closeDropdowns = () => {
        setActiveDropdown(null);
        setConfirmDelete(false);
    };

    const handleAmountSubmit = () => {
        const parsed = Number.parseFloat(amountValue);
        if (!Number.isNaN(parsed) && onSetAmount) {
            // Convert to cents (minor units)
            const amountInCents = Math.round(parsed * 100);
            onSetAmount(amountInCents);
            setAmountValue("");
            closeDropdowns();
        }
    };

    return (
        <div
            className={cn(
                "bg-background/95 fixed bottom-4 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-lg border shadow-lg backdrop-blur-sm",
                className
            )}
            data-testid="bulk-edit-toolbar"
            ref={toolbarRef}
        >
            <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                {/* Progress indicator or selection count */}
                {progress ? (
                    <ProgressBar progress={progress} />
                ) : (
                    <span className="text-sm font-medium text-nowrap">Edit {selectedCount}</span>
                )}

                <div className="bg-border mx-2 h-6 w-px" />

                {/* Tags button */}
                {onSetTags && (
                    <>
                        <button
                            type="button"
                            data-testid="bulk-edit-tags-button"
                            onClick={() =>
                                setActiveDropdown(activeDropdown === "tags" ? null : "tags")
                            }
                            aria-expanded={activeDropdown === "tags"}
                            aria-controls={
                                activeDropdown === "tags" ? `${panelIdPrefix}-tags` : undefined
                            }
                            disabled={!!progress}
                            className={cn(
                                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                                "hover:bg-accent focus:ring-primary focus:ring-2 focus:outline-none",
                                "disabled:pointer-events-none disabled:opacity-50",
                                activeDropdown === "tags" && "bg-accent"
                            )}
                        >
                            <svg
                                className="h-4 w-4"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"
                                />
                            </svg>
                            Tags
                        </button>

                        {activeDropdown === "tags" && (
                            <BulkTagPanel
                                id={`${panelIdPrefix}-tags`}
                                tags={availableTags}
                                apply={onSetTags}
                                close={closeDropdowns}
                            />
                        )}
                    </>
                )}

                {duplicateActions && <div onClickCapture={dismiss}>{duplicateActions}</div>}

                {/* Status button */}
                {onSetStatus && availableStatuses.length > 0 && (
                    <div className="relative">
                        <button
                            type="button"
                            data-testid="bulk-edit-status-button"
                            onClick={() =>
                                setActiveDropdown(activeDropdown === "status" ? null : "status")
                            }
                            aria-haspopup="true"
                            aria-expanded={activeDropdown === "status"}
                            aria-controls={
                                activeDropdown === "status" ? `${panelIdPrefix}-status` : undefined
                            }
                            disabled={!!progress}
                            className={cn(
                                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                                "hover:bg-accent focus:ring-primary focus:ring-2 focus:outline-none",
                                "disabled:pointer-events-none disabled:opacity-50",
                                activeDropdown === "status" && "bg-accent"
                            )}
                        >
                            <svg
                                className="h-4 w-4"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                                />
                            </svg>
                            Status
                        </button>

                        {activeDropdown === "status" && (
                            <div
                                className="bg-popover absolute bottom-full left-0 mb-2 w-40 rounded-lg border p-2 shadow-lg"
                                id={`${panelIdPrefix}-status`}
                            >
                                {availableStatuses.map((status) => (
                                    <button
                                        key={status.id}
                                        type="button"
                                        onClick={() => {
                                            onSetStatus(status.id);
                                            closeDropdowns();
                                        }}
                                        className="hover:bg-accent block w-full rounded px-2 py-1.5 text-left text-sm"
                                    >
                                        {status.label}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* Account button */}
                {onSetAccount && availableAccounts.length > 0 && (
                    <div className="relative">
                        <button
                            type="button"
                            onClick={() =>
                                setActiveDropdown(activeDropdown === "account" ? null : "account")
                            }
                            aria-haspopup="true"
                            aria-expanded={activeDropdown === "account"}
                            aria-controls={
                                activeDropdown === "account"
                                    ? `${panelIdPrefix}-account`
                                    : undefined
                            }
                            disabled={!!progress}
                            className={cn(
                                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                                "hover:bg-accent focus:ring-primary focus:ring-2 focus:outline-none",
                                "disabled:pointer-events-none disabled:opacity-50",
                                activeDropdown === "account" && "bg-accent"
                            )}
                        >
                            <svg
                                className="h-4 w-4"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
                                />
                            </svg>
                            Account
                        </button>

                        {activeDropdown === "account" && (
                            <div
                                className="bg-popover absolute bottom-full left-0 mb-2 w-48 rounded-lg border p-2 shadow-lg"
                                id={`${panelIdPrefix}-account`}
                            >
                                {availableAccounts.map((account) => (
                                    <button
                                        key={account.id}
                                        type="button"
                                        onClick={() => {
                                            onSetAccount(account.id);
                                            closeDropdowns();
                                        }}
                                        className="hover:bg-accent block w-full rounded px-2 py-1.5 text-left text-sm"
                                    >
                                        {account.label}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* Notes button */}
                {onSetNotes && (
                    <div className="relative">
                        <button
                            type="button"
                            data-testid="bulk-edit-notes-button"
                            onClick={() =>
                                setActiveDropdown(activeDropdown === "notes" ? null : "notes")
                            }
                            disabled={!!progress}
                            className={cn(
                                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                                "hover:bg-accent focus:ring-primary focus:ring-2 focus:outline-none",
                                "disabled:pointer-events-none disabled:opacity-50",
                                activeDropdown === "notes" && "bg-accent"
                            )}
                        >
                            <svg
                                className="h-4 w-4"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                                />
                            </svg>
                            Notes
                        </button>

                        {activeDropdown === "notes" && (
                            <div
                                className="bg-popover absolute bottom-full left-0 mb-2 w-64 rounded-lg border p-3 shadow-lg"
                                onKeyDown={handleKeyDown}
                            >
                                <Input
                                    ref={notesInputRef}
                                    type="text"
                                    value={notesValue}
                                    onChange={(e) => setNotesValue(e.target.value)}
                                    placeholder="Enter notes..."
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter" && notesValue.trim()) {
                                            onSetNotes(notesValue.trim());
                                            setNotesValue("");
                                            closeDropdowns();
                                        } else if (e.key === "Escape") {
                                            setNotesValue("");
                                            closeDropdowns();
                                        }
                                    }}
                                />
                                <div className="mt-2 flex justify-end gap-2">
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => {
                                            setNotesValue("");
                                            closeDropdowns();
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        onClick={() => {
                                            if (notesValue.trim()) {
                                                onSetNotes(notesValue.trim());
                                                setNotesValue("");
                                                closeDropdowns();
                                            }
                                        }}
                                        disabled={!notesValue.trim()}
                                    >
                                        Apply
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Amount button */}
                {onSetAmount && (
                    <div className="relative">
                        <button
                            type="button"
                            onClick={() =>
                                setActiveDropdown(activeDropdown === "amount" ? null : "amount")
                            }
                            disabled={!!progress}
                            className={cn(
                                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                                "hover:bg-accent focus:ring-primary focus:ring-2 focus:outline-none",
                                "disabled:pointer-events-none disabled:opacity-50",
                                activeDropdown === "amount" && "bg-accent"
                            )}
                        >
                            <svg
                                className="h-4 w-4"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                                />
                            </svg>
                            Amount
                        </button>

                        {activeDropdown === "amount" && (
                            <div
                                className="bg-popover absolute bottom-full left-0 mb-2 w-48 rounded-lg border p-3 shadow-lg"
                                onKeyDown={handleKeyDown}
                            >
                                <div className="relative">
                                    <span className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm">
                                        $
                                    </span>
                                    <Input
                                        ref={amountInputRef}
                                        type="number"
                                        step="0.01"
                                        value={amountValue}
                                        onChange={(e) => setAmountValue(e.target.value)}
                                        placeholder="0.00"
                                        className="pl-7"
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                                handleAmountSubmit();
                                            } else if (e.key === "Escape") {
                                                setAmountValue("");
                                                closeDropdowns();
                                            }
                                        }}
                                    />
                                </div>
                                <div className="mt-2 flex justify-end gap-2">
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => {
                                            setAmountValue("");
                                            closeDropdowns();
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        onClick={handleAmountSubmit}
                                        disabled={
                                            !amountValue ||
                                            Number.isNaN(Number.parseFloat(amountValue))
                                        }
                                    >
                                        Apply
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Delete button */}
                {onDelete && (
                    <ShortcutTooltip
                        label="Delete selected transactions"
                        shortcut={TRANSACTION_COMMANDS.deleteSelected.shortcut}
                    >
                        <button
                            type="button"
                            onClick={handleDelete}
                            disabled={!!progress}
                            data-testid="bulk-delete"
                            className={cn(
                                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                                "hover:bg-destructive/10 focus:ring-destructive focus:ring-2 focus:outline-none",
                                "disabled:pointer-events-none disabled:opacity-50",
                                confirmDelete
                                    ? "bg-destructive text-destructive-foreground"
                                    : "text-destructive"
                            )}
                        >
                            <svg
                                className="h-4 w-4"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                                />
                            </svg>
                            {confirmDelete ? "Confirm Delete" : "Delete"}
                        </button>
                    </ShortcutTooltip>
                )}

                <div className="bg-border mx-2 h-6 w-px" />

                {/* Clear selection */}
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                        onClearSelection();
                        closeDropdowns();
                    }}
                    disabled={!!progress}
                    data-testid="clear-selection"
                >
                    Clear
                </Button>
            </div>
        </div>
    );
}
