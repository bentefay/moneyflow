"use client";

/**
 * AccountRow Component
 *
 * Individual row in the accounts list with per-field inline editing support.
 * Shows account name, type, currency, balance, and ownership percentages.
 *
 * Each field can be edited individually by clicking on it:
 * - Name: Text input
 * - Account Number: Text input (shown below name)
 * - Type: Select dropdown
 * - Currency: CurrencySelect component
 *
 * All editors support:
 * - Enter to save
 * - Escape to cancel
 * - Click outside to save
 */

import { TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTransientFlag } from "@/components/ui/use-transient-flag";
import { resolvePersonDisplayName } from "@/lib/crdt/person";
import type { Account, Person } from "@/lib/crdt/schema";
import { Currencies } from "@/lib/domain/currencies";
import {
    createCurrencyFormatter,
    getCurrency,
    type MoneyMinorUnits,
    resolveAccountCurrency
} from "@/lib/domain/currency";
import { isValidOwnership } from "@/lib/domain/ownership";
import { cn } from "@/lib/utils";

import { CurrencySelect } from "./CurrencySelect";
import { OwnershipEditor } from "./OwnershipEditor";

export interface AccountRowProps {
    /** Account data */
    account: Account;
    /**
     * All people in the vault, keyed by id. Loro map projections can also carry the `$cid`
     * container marker as a plain string, so the row guards on the value shape before reading it.
     */
    people: Record<string, Person | string>;
    /** Vault's default currency code (used for fallback display) */
    vaultDefaultCurrency: string;
    /** Callback when account is updated */
    onUpdate: (id: string, data: Partial<Account>) => void;
    /** Callback when account is deleted */
    onDelete: (id: string) => void;
    /** Whether this account can be deleted (FR-013: last account cannot be deleted) */
    canDelete?: boolean;
    /** Whether this row is expanded to show ownership editor */
    isExpanded?: boolean;
    /** Callback when row expansion is toggled */
    onToggleExpand?: () => void;
    /** Additional CSS classes */
    className?: string;
}

/** How long the two-click delete confirmation stays armed. */
const DELETE_CONFIRM_MS = 3000;

/** Account type labels */
const ACCOUNT_TYPES: Record<string, string> = {
    checking: "Checking",
    savings: "Savings",
    credit: "Credit Card",
    cash: "Cash",
    loan: "Loan",
    investment: "Investment"
};

/** Which field is currently being edited (or "all" for full edit mode) */
type EditingField = "name" | "accountNumber" | "type" | "currency" | "all" | null;

/**
 * Activates a `role="button"` element from the keyboard.
 *
 * Enter and Space are the two keys a native button responds to, so div/span affordances must
 * reproduce them to stay reachable without a mouse.
 */
function activateOnEnterOrSpace(activate: () => void) {
    return (event: React.KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        activate();
    };
}

// Header and body share tracks based on the available width beside the vault sidebar.
export const accountColumns =
    "items-center @4xl:grid-cols-[1.25rem_minmax(0,2fr)_7rem_8rem_minmax(0,1.4fr)_7rem_5rem] @4xl:gap-4 @4xl:px-4";

/**
 * Account row component with per-field inline editing.
 */
export function AccountRow({
    account,
    people,
    vaultDefaultCurrency,
    onUpdate,
    onDelete,
    canDelete = true,
    isExpanded = false,
    onToggleExpand,
    className
}: AccountRowProps) {
    // Per-field editing state ("all" = full edit mode from edit button)
    const [editingField, setEditingField] = useState<EditingField>(null);
    const [editedName, setEditedName] = useState(account.name);
    const [editedAccountNumber, setEditedAccountNumber] = useState(account.accountNumber || "");
    const [editedType, setEditedType] = useState<
        "checking" | "savings" | "credit" | "cash" | "loan"
    >(account.accountType || "checking");
    const [editedCurrency, setEditedCurrency] = useState(account.currency || "");
    const {
        isActive: showDeleteConfirm,
        activate: armDeleteConfirm,
        reset: clearDeleteConfirm
    } = useTransientFlag(DELETE_CONFIRM_MS);
    const [previousAccount, setPreviousAccount] = useState(account);

    // Adjust draft state during render when an externally updated account arrives.
    if (account !== previousAccount) {
        setPreviousAccount(account);
        setEditedName(account.name);
        setEditedAccountNumber(account.accountNumber || "");
        setEditedType(account.accountType || "checking");
        setEditedCurrency(account.currency || "");
    }

    // Whether in full edit mode (all fields editable at once)
    const isEditMode = editingField === "all";

    // Refs for input focus management
    const nameInputRef = useRef<HTMLInputElement>(null);
    const accountNumberInputRef = useRef<HTMLInputElement>(null);
    const typeSelectRef = useRef<HTMLSelectElement>(null);

    // Resolve currency with inheritance indicator
    const { code: resolvedCurrency, isInherited } = resolveAccountCurrency(
        account.currency,
        vaultDefaultCurrency
    );

    // Get currency info for formatting using resolved currency
    const currency = getCurrency(resolvedCurrency) || Currencies.USD;
    const formatter = createCurrencyFormatter(currency, "en-US");
    const balance = account.balance as MoneyMinorUnits;

    // Get owner names as a comma-separated string
    const ownerNames = Object.keys(account.ownerships || {})
        .map((personId) => {
            const person = people[personId];
            if (typeof person === "object") {
                const pct = account.ownerships[personId];
                return `${resolvePersonDisplayName(person)} (${pct.toFixed(0)}%)`;
            }
            return null;
        })
        .filter(Boolean)
        .join(", ");

    // Focus input when editing starts
    useEffect(() => {
        if (editingField === "name" && nameInputRef.current) {
            nameInputRef.current.focus();
            nameInputRef.current.select();
        } else if (editingField === "accountNumber" && accountNumberInputRef.current) {
            accountNumberInputRef.current.focus();
            accountNumberInputRef.current.select();
        } else if (editingField === "type" && typeSelectRef.current) {
            typeSelectRef.current.focus();
        }
    }, [editingField]);

    // Save name field
    const saveName = useCallback(() => {
        const newName = editedName.trim() || "Untitled Account";
        if (newName !== account.name) {
            onUpdate(account.id, { name: newName });
        }
        setEditingField(null);
    }, [account.id, account.name, editedName, onUpdate]);

    // Save account number field
    const saveAccountNumber = useCallback(() => {
        const newNumber = editedAccountNumber.trim() || undefined;
        if (newNumber !== (account.accountNumber || undefined)) {
            onUpdate(account.id, { accountNumber: newNumber });
        }
        setEditingField(null);
    }, [account.id, account.accountNumber, editedAccountNumber, onUpdate]);

    // Save type field
    const saveType = useCallback(() => {
        if (editedType !== account.accountType) {
            onUpdate(account.id, { accountType: editedType });
        }
        setEditingField(null);
    }, [account.id, account.accountType, editedType, onUpdate]);

    // Cancel editing
    const cancelEditing = useCallback(() => {
        setEditedName(account.name);
        setEditedAccountNumber(account.accountNumber || "");
        setEditedType(account.accountType || "checking");
        setEditedCurrency(account.currency || "");
        setEditingField(null);
    }, [account]);

    // Handle keyboard events for fields
    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent, saveHandler: () => void) => {
            if (e.key === "Enter") {
                e.preventDefault();
                saveHandler();
            } else if (e.key === "Escape") {
                e.preventDefault();
                cancelEditing();
            }
        },
        [cancelEditing]
    );

    // Start editing a field
    const startEditing = useCallback((field: EditingField, e: React.MouseEvent) => {
        e.stopPropagation();
        setEditingField(field);
    }, []);

    // Toggle the ownership panel from the dedicated expand control
    const handleExpandClick = useCallback(
        (e: React.MouseEvent) => {
            e.stopPropagation();
            onToggleExpand?.();
        },
        [onToggleExpand]
    );

    // Enter full edit mode (all fields editable)
    const enterEditMode = useCallback((e: React.MouseEvent) => {
        e.stopPropagation();
        setEditingField("all");
    }, []);

    // Exit edit mode and save all changes
    const exitEditMode = useCallback(
        (e: React.MouseEvent) => {
            e.stopPropagation();
            // Save all changed values
            const updates: Partial<Account> = {};
            const newName = editedName.trim() || "Untitled Account";
            if (newName !== account.name) updates.name = newName;
            const newNumber = editedAccountNumber.trim() || undefined;
            if (newNumber !== (account.accountNumber || undefined))
                updates.accountNumber = newNumber;
            if (editedType !== account.accountType) updates.accountType = editedType;
            if (editedCurrency !== (account.currency || "")) updates.currency = editedCurrency;

            if (Object.keys(updates).length > 0) {
                onUpdate(account.id, updates);
            }
            setEditingField(null);
        },
        [account, editedName, editedAccountNumber, editedType, editedCurrency, onUpdate]
    );

    // Handle currency change from CurrencySelect
    const handleCurrencyChange = useCallback(
        (newCurrency: string) => {
            setEditedCurrency(newCurrency);
            // In edit mode, just update state - save happens on exitEditMode
            // Otherwise, save immediately since CurrencySelect is a popover
            if (!isEditMode) {
                if (newCurrency !== (account.currency || "")) {
                    onUpdate(account.id, { currency: newCurrency });
                }
                setEditingField(null);
            }
        },
        [account.id, account.currency, onUpdate, isEditMode]
    );

    // Handle ownership change - filter out $cid from loro-mirror
    const handleOwnershipChange = useCallback(
        (newOwnerships: Record<string, number>) => {
            // Filter out $cid property that loro-mirror injects, then cast back to expected type
            const filtered = Object.fromEntries(
                Object.entries(newOwnerships).filter(([key]) => key !== "$cid")
            );
            onUpdate(account.id, { ownerships: filtered as unknown as typeof account.ownerships });
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps -- typeof account.ownerships is a type reference, not runtime dependency
        [account.id, onUpdate]
    );

    // Handle delete with confirmation
    const handleDelete = useCallback(
        (e: React.MouseEvent) => {
            e.stopPropagation();
            if (showDeleteConfirm) {
                onDelete(account.id);
                clearDeleteConfirm();
            } else {
                armDeleteConfirm();
            }
        },
        [account.id, armDeleteConfirm, clearDeleteConfirm, onDelete, showDeleteConfirm]
    );

    // Check if ownerships are valid
    const ownershipsValid = isValidOwnership(account.ownerships || {});

    return (
        <div
            className={cn(
                "group border-b",
                !ownershipsValid && "border-l-4 border-l-amber-400",
                className
            )}
            role="presentation"
        >
            {/* Main row */}
            <div
                className={cn(
                    accountColumns,
                    "grid grid-cols-[2rem_minmax(0,1fr)_7rem] gap-2 px-3 py-3",
                    "hover:bg-accent/50 cursor-pointer transition-colors",
                    isExpanded && "bg-accent/30"
                )}
                onClick={onToggleExpand}
                role="row"
            >
                {/* Expand/collapse control — the keyboard route into the ownership panel. */}
                <div className="w-5 shrink-0">
                    <button
                        type="button"
                        onClick={handleExpandClick}
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? "Collapse" : "Expand"} ownership for ${account.name}`}
                        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-2 flex size-[44px] items-center justify-center rounded focus-visible:ring-2 focus-visible:outline-none @4xl:-ml-3"
                    >
                        <svg
                            className={cn(
                                "h-4 w-4 transition-transform",
                                isExpanded && "rotate-90"
                            )}
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            aria-hidden="true"
                        >
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M9 5l7 7-7 7"
                            />
                        </svg>
                    </button>
                </div>

                {/* Account name & number */}
                <div className="min-w-0 flex-1">
                    {/* Name field */}
                    {editingField === "name" || isEditMode ? (
                        <div onClick={(e) => e.stopPropagation()}>
                            <Input
                                ref={nameInputRef}
                                value={editedName}
                                onChange={(e) => setEditedName(e.target.value)}
                                onKeyDown={(e) => !isEditMode && handleKeyDown(e, saveName)}
                                onBlur={() => !isEditMode && saveName()}
                                placeholder="Account name"
                                className="h-8"
                            />
                        </div>
                    ) : (
                        <div
                            className={cn(
                                "group/name -mx-1 cursor-text truncate rounded px-1 font-medium",
                                "hover:bg-accent/50 hover:ring-border hover:ring-1",
                                "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
                            )}
                            onClick={(e) => startEditing("name", e)}
                            onKeyDown={activateOnEnterOrSpace(() => setEditingField("name"))}
                            role="button"
                            tabIndex={0}
                            title="Click to edit name"
                        >
                            {account.name}
                        </div>
                    )}

                    {/* Account number field */}
                    {editingField === "accountNumber" || isEditMode ? (
                        <div onClick={(e) => e.stopPropagation()}>
                            <Input
                                ref={accountNumberInputRef}
                                value={editedAccountNumber}
                                onChange={(e) => setEditedAccountNumber(e.target.value)}
                                onKeyDown={(e) =>
                                    !isEditMode && handleKeyDown(e, saveAccountNumber)
                                }
                                onBlur={() => !isEditMode && saveAccountNumber()}
                                placeholder="Account number (optional)"
                                className="mt-1 h-7 text-sm"
                            />
                        </div>
                    ) : account.accountNumber ? (
                        <div
                            className={cn(
                                "text-muted-foreground -mx-1 cursor-text truncate rounded px-1 text-sm",
                                "hover:bg-accent/50 hover:ring-border hover:ring-1",
                                "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
                            )}
                            onClick={(e) => startEditing("accountNumber", e)}
                            onKeyDown={activateOnEnterOrSpace(() =>
                                setEditingField("accountNumber")
                            )}
                            role="button"
                            tabIndex={0}
                            title="Click to edit account number"
                        >
                            ···{account.accountNumber.slice(-4)}
                        </div>
                    ) : (
                        <div
                            className={cn(
                                "text-muted-foreground -mx-1 cursor-text truncate rounded px-1 text-sm",
                                "hover:bg-accent/50 hover:ring-border hover:ring-1",
                                "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
                            )}
                            onClick={(e) => startEditing("accountNumber", e)}
                            onKeyDown={activateOnEnterOrSpace(() =>
                                setEditingField("accountNumber")
                            )}
                            role="button"
                            tabIndex={0}
                            title="Click to add account number"
                        >
                            No account number
                        </div>
                    )}
                </div>

                <div className="col-span-2 col-start-1 row-start-2 flex min-w-0 flex-wrap items-center gap-2 @4xl:contents">
                    {/* Account type */}
                    <div className="min-w-0 @4xl:w-28">
                        {editingField === "type" || isEditMode ? (
                            <select
                                ref={typeSelectRef}
                                value={editedType}
                                onChange={(e) => {
                                    const value = e.target.value as
                                        | "checking"
                                        | "savings"
                                        | "credit"
                                        | "cash"
                                        | "loan";
                                    setEditedType(value);
                                    // In edit mode, just update state
                                    if (!isEditMode) {
                                        if (value !== account.accountType) {
                                            onUpdate(account.id, { accountType: value });
                                        }
                                        setEditingField(null);
                                    }
                                }}
                                onKeyDown={(e) => !isEditMode && handleKeyDown(e, saveType)}
                                onBlur={() => !isEditMode && saveType()}
                                onClick={(e) => e.stopPropagation()}
                                className="border-input bg-background h-8 w-full appearance-none rounded-md border bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20fill%3D%22none%22%20viewBox%3D%220%200%2020%2020%22%3E%3Cpath%20stroke%3D%22%236b7280%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20stroke-width%3D%221.5%22%20d%3D%22m6%208%204%204%204-4%22%2F%3E%3C%2Fsvg%3E')] bg-[length:1.25rem] bg-[right_0.25rem_center] bg-no-repeat px-2 pr-6 text-sm"
                            >
                                {Object.entries(ACCOUNT_TYPES).map(([value, label]) => (
                                    <option key={value} value={value}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            <span
                                className={cn(
                                    "bg-muted text-muted-foreground inline-block cursor-pointer rounded px-2 py-0.5 text-xs",
                                    "hover:bg-accent hover:ring-border hover:ring-1",
                                    "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
                                )}
                                onClick={(e) => startEditing("type", e)}
                                onKeyDown={activateOnEnterOrSpace(() => setEditingField("type"))}
                                role="button"
                                tabIndex={0}
                                title="Click to change type"
                            >
                                {ACCOUNT_TYPES[account.accountType || "checking"] ||
                                    account.accountType}
                            </span>
                        )}
                    </div>

                    {/* Currency */}
                    <div className="min-w-0 text-sm" onClick={(e) => e.stopPropagation()}>
                        {editingField === "currency" || isEditMode ? (
                            <CurrencySelect
                                className="w-auto max-w-full gap-1 px-2"
                                value={editedCurrency}
                                vaultDefaultCurrency={vaultDefaultCurrency}
                                onChange={handleCurrencyChange}
                            />
                        ) : (
                            <span
                                className={cn(
                                    "-mx-1 inline-flex cursor-pointer items-center gap-1 rounded px-1",
                                    "hover:bg-accent/50 hover:ring-border hover:ring-1",
                                    "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                                    isInherited && "text-muted-foreground"
                                )}
                                onClick={(e) => startEditing("currency", e)}
                                onKeyDown={activateOnEnterOrSpace(() =>
                                    setEditingField("currency")
                                )}
                                role="button"
                                tabIndex={0}
                                title="Click to change currency"
                            >
                                {resolvedCurrency}
                                {isInherited && (
                                    <span className="text-muted-foreground text-xs">(default)</span>
                                )}
                            </span>
                        )}
                    </div>
                </div>
                {/* Owners */}
                <div className="text-muted-foreground hidden min-w-0 truncate text-sm @4xl:block">
                    {ownerNames || <span className="text-amber-500 italic">No owners</span>}
                </div>

                {/* Balance */}
                <div
                    className={cn(
                        "w-28 shrink-0 text-right font-medium wrap-anywhere tabular-nums",
                        balance < 0 ? "text-red-600 dark:text-red-400" : "text-foreground"
                    )}
                >
                    {formatter.format(balance)}
                </div>

                {/* Actions */}
                <div
                    className={cn(
                        "flex justify-end gap-1 transition-opacity @max-4xl:[&>button]:size-[44px]",
                        isEditMode
                            ? "opacity-100"
                            : "group-hover:opacity-100 focus-within:opacity-100 @4xl:opacity-0"
                    )}
                >
                    {/* Edit / Done button */}
                    {isEditMode ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={exitEditMode}
                            className="h-7 w-7 p-0 text-green-600 hover:bg-green-100 hover:text-green-700 dark:text-green-400 dark:hover:bg-green-900/30"
                            aria-label="Save changes"
                        >
                            {/* Checkmark icon */}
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
                                    d="M5 13l4 4L19 7"
                                />
                            </svg>
                        </Button>
                    ) : (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={enterEditMode}
                            className="text-muted-foreground hover:text-foreground h-7 w-7 p-0"
                            aria-label="Edit account"
                        >
                            {/* Pencil icon */}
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
                                    d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                                />
                            </svg>
                        </Button>
                    )}

                    {/* Delete button */}
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleDelete}
                        disabled={!canDelete}
                        title={canDelete ? undefined : "Cannot delete the last account"}
                        className={cn(
                            "h-7 w-7 p-0",
                            !canDelete && "cursor-not-allowed opacity-50",
                            showDeleteConfirm
                                ? "bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400"
                                : "text-muted-foreground hover:text-destructive"
                        )}
                        aria-label={showDeleteConfirm ? "Confirm delete" : "Delete account"}
                    >
                        {showDeleteConfirm ? (
                            <TriangleAlert aria-hidden="true" className="size-4" />
                        ) : (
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
                        )}
                    </Button>
                </div>
            </div>

            {/* Expanded ownership editor */}
            {isExpanded && (
                <div className="bg-accent/20 border-t p-4 @4xl:pl-[3.25rem]">
                    <div className="max-w-md">
                        <h4 className="mb-3 text-sm font-medium">Ownership</h4>
                        <OwnershipEditor
                            ownerships={account.ownerships || {}}
                            onChange={handleOwnershipChange}
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
