"use client";

import { PopoverClose } from "@radix-ui/react-popover";
import { ChevronDown, Trash2, TriangleAlert, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { InlineTextField } from "@/components/ui/inline-text-field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTransientFlag } from "@/components/ui/use-transient-flag";
import { resolvePersonDisplayName } from "@/lib/crdt/person";
import type { Account, AccountInput, Person } from "@/lib/crdt/schema";
import { Currencies } from "@/lib/domain/currencies";
import {
    createCurrencyFormatter,
    getCurrency,
    resolveAccountCurrency
} from "@/lib/domain/currency";
import { isValidOwnership } from "@/lib/domain/ownership";
import { cn } from "@/lib/utils";
import {
    ACCOUNT_TYPES,
    AccountTypeSchema,
    type AccountType,
    type Percentage,
    asPercentage
} from "@/types";

import { CurrencySelect } from "./CurrencySelect";
import { OwnershipEditor, ownerColor } from "./OwnershipEditor";

export interface AccountRowProps {
    account: Account;
    people: Record<string, Person | string>;
    vaultDefaultCurrency: string;
    onUpdate: (id: string, data: Partial<AccountInput>) => void;
    onDelete: (id: string) => void;
    canDelete?: boolean;
    className?: string;
}

const typeLabels: Record<AccountType, string> = {
    checking: "Checking",
    savings: "Savings",
    credit: "Credit Card",
    cash: "Cash",
    loan: "Loan"
};

// Header and body share tracks based on the available width beside the vault sidebar.
export const accountColumns =
    "items-center @4xl:grid-cols-[minmax(0,2fr)_7rem_8rem_minmax(0,2fr)_7rem_44px] @4xl:gap-4 @4xl:px-4";

export function AccountRow({
    account,
    people,
    vaultDefaultCurrency,
    onUpdate,
    onDelete,
    canDelete = true,
    className
}: AccountRowProps) {
    const [editingType, setEditingType] = useState(false);
    const {
        isActive: confirming,
        activate: confirmDelete,
        reset: cancelDelete
    } = useTransientFlag(3000);
    const { code } = resolveAccountCurrency(account.currency, vaultDefaultCurrency);
    const formatter = createCurrencyFormatter(getCurrency(code) || Currencies.USD, "en-US");
    const type = account.accountType ?? "checking";
    // Loro map projections include a non-numeric container marker.
    const owners = Object.entries(account.ownerships ?? {}).filter(
        (entry): entry is [string, Percentage] => typeof entry[1] === "number"
    );
    const ownerships = Object.fromEntries(owners);
    const valid = isValidOwnership(ownerships);
    const labels = owners.map(([id, percentage]) => {
        const person = people[id];
        const name = typeof person === "object" ? resolvePersonDisplayName(person) : "Former owner";
        return `${name} (${Number(percentage.toFixed(2))}%)`;
    });
    const ownershipLabel = labels.join(", ") || "No owners";

    return (
        <div
            role="row"
            className={cn(
                accountColumns,
                "hover:bg-muted/30 grid grid-cols-[minmax(0,1fr)_auto_44px] gap-2 px-3 py-3 transition-colors",
                !valid && "border-l-4 border-l-amber-400",
                className
            )}
        >
            <div role="cell" className="min-w-0 space-y-1 font-medium">
                <InlineTextField
                    label="Account name"
                    value={account.name}
                    display={account.name}
                    onSave={(name) => onUpdate(account.id, { name: name || "Untitled Account" })}
                />
                <div className="text-muted-foreground text-sm font-normal">
                    <InlineTextField
                        label="Account number (optional)"
                        value={account.accountNumber ?? ""}
                        display={
                            account.accountNumber
                                ? `···${account.accountNumber.slice(-4)}`
                                : "No account number"
                        }
                        onSave={(accountNumber) =>
                            onUpdate(account.id, { accountNumber: accountNumber || undefined })
                        }
                    />
                </div>
            </div>
            <div
                className="col-span-3 row-start-2 flex min-w-0 flex-wrap items-center gap-2 @4xl:contents"
                role="presentation"
            >
                <div role="cell">
                    {editingType ? (
                        <select
                            autoFocus
                            aria-label="Account type"
                            value={type}
                            onChange={(event) => {
                                const accountType = AccountTypeSchema.parse(event.target.value);
                                if (accountType !== type) onUpdate(account.id, { accountType });
                                setEditingType(false);
                            }}
                            onKeyDown={(event) => {
                                if (event.key === "Escape") setEditingType(false);
                            }}
                            onBlur={() => setEditingType(false)}
                            className="bg-background border-input h-9 w-28 cursor-pointer rounded border text-sm"
                        >
                            {ACCOUNT_TYPES.map((key) => (
                                <option key={key} value={key}>
                                    {typeLabels[key]}
                                </option>
                            ))}
                        </select>
                    ) : (
                        <button
                            type="button"
                            title="Click to change type"
                            onClick={() => setEditingType(true)}
                            className="bg-muted hover:bg-accent cursor-pointer rounded-md px-2 py-1.5 text-xs font-medium"
                        >
                            {typeLabels[type]}
                        </button>
                    )}
                </div>
                <div role="cell">
                    <CurrencySelect
                        className="dark:hover:bg-accent w-auto max-w-full gap-1 border-0 bg-transparent px-1.5 shadow-none dark:bg-transparent"
                        value={account.currency ?? ""}
                        vaultDefaultCurrency={vaultDefaultCurrency}
                        onChange={(currency) => {
                            if (currency !== (account.currency ?? ""))
                                onUpdate(account.id, { currency });
                        }}
                    />
                </div>
                <div role="cell" className="max-w-full min-w-0 @max-4xl:ml-auto @max-4xl:flex-1">
                    <Popover>
                        <PopoverTrigger asChild>
                            <button
                                type="button"
                                aria-label={`Edit ownership for ${account.name}: ${ownershipLabel}`}
                                title={ownershipLabel}
                                className="hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent flex max-w-full cursor-pointer items-center gap-1 rounded-lg p-1 text-left text-sm focus-visible:ring-2 @max-4xl:ml-auto @max-4xl:min-h-[44px] @4xl:gap-2 @4xl:p-2"
                            >
                                {!valid && (
                                    <TriangleAlert
                                        aria-hidden="true"
                                        className="size-4 shrink-0 text-amber-600"
                                    />
                                )}
                                {labels.length > 1 && (
                                    <span className="whitespace-nowrap @sm:hidden">
                                        {labels.length} owners
                                    </span>
                                )}
                                <span
                                    className={cn(
                                        "min-w-0 space-y-1",
                                        labels.length > 1 && "@max-sm:hidden"
                                    )}
                                >
                                    {labels.length === 0 && "No owners"}
                                    {labels.slice(0, 2).map((label, index) => (
                                        <span
                                            key={owners[index][0]}
                                            className="flex items-center gap-2"
                                        >
                                            <span
                                                aria-hidden="true"
                                                className={cn(
                                                    "size-2 shrink-0 rounded-full",
                                                    ownerColor(index)
                                                )}
                                            />
                                            <span className="truncate tabular-nums">{label}</span>
                                        </span>
                                    ))}
                                    {labels.length > 2 && (
                                        <span className="text-muted-foreground block text-xs">
                                            +{labels.length - 2} more
                                        </span>
                                    )}
                                </span>
                                <ChevronDown
                                    aria-hidden="true"
                                    className="text-muted-foreground size-4 shrink-0"
                                />
                            </button>
                        </PopoverTrigger>
                        <PopoverContent
                            aria-label={`Ownership for ${account.name}`}
                            collisionPadding={10}
                            align="end"
                            className="max-h-[var(--radix-popover-content-available-height)] w-[min(22rem,calc(100vw-24px))] overflow-y-auto rounded-xl shadow-lg"
                        >
                            <div className="mb-4 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <h3 className="font-semibold">Ownership</h3>
                                    <p className="text-muted-foreground truncate text-sm">
                                        {account.name}
                                    </p>
                                </div>
                                <PopoverClose asChild>
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        aria-label="Close ownership editor"
                                    >
                                        <X />
                                    </Button>
                                </PopoverClose>
                            </div>
                            <OwnershipEditor
                                ownerships={ownerships}
                                onChange={(next) =>
                                    onUpdate(account.id, {
                                        ownerships: Object.fromEntries(
                                            Object.entries(next).map(([id, value]) => [
                                                id,
                                                asPercentage(value)
                                            ])
                                        )
                                    })
                                }
                            />
                        </PopoverContent>
                    </Popover>
                </div>
            </div>
            <div
                role="cell"
                className={cn(
                    "col-start-2 row-start-1 max-w-32 text-right font-medium wrap-anywhere tabular-nums @4xl:col-auto @4xl:row-auto",
                    account.balance < 0 && "text-red-600 dark:text-red-400"
                )}
            >
                {formatter.format(account.balance)}
            </div>
            <div role="cell" className="col-start-3 row-start-1 @4xl:col-auto @4xl:row-auto">
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={!canDelete}
                    className={cn(
                        "text-muted-foreground hover:text-destructive size-[44px]",
                        confirming && "text-destructive bg-destructive/10"
                    )}
                    title={canDelete ? undefined : "Cannot delete the last account"}
                    aria-label={confirming ? "Confirm delete" : "Delete account"}
                    onBlur={cancelDelete}
                    onClick={() => {
                        if (confirming) onDelete(account.id);
                        else confirmDelete();
                    }}
                >
                    {confirming ? <TriangleAlert /> : <Trash2 />}
                </Button>
            </div>
        </div>
    );
}
