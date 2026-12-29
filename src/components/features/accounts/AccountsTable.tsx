"use client";

/**
 * AccountsTable Component
 *
 * Table displaying all accounts with inline editing and ownership management.
 * Connects to Loro state for real-time sync.
 */

import { useCallback, useMemo, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    useActiveAccounts,
    useActivePeople,
    useVaultAction,
    useVaultPreferences
} from "@/lib/crdt/context";
import type { Account, AccountInput } from "@/lib/crdt/schema";
import { createEqualOwnerships } from "@/lib/domain/ownership";
import { cn } from "@/lib/utils";

import { AccountRow, accountColumns } from "./AccountRow";

export interface AccountsTableProps {
    /** Additional CSS classes */
    className?: string;
}

/**
 * Accounts table with inline editing and real-time sync.
 */
export function AccountsTable({ className }: AccountsTableProps) {
    const accounts = useActiveAccounts();
    const people = useActivePeople();
    const preferences = useVaultPreferences();

    // Get vault default currency (fallback to USD)
    const defaultCurrency = preferences?.defaultCurrency ?? "USD";

    const [expandedAccountId, setExpandedAccountId] = useState<string | null>(null);
    const [isAddingAccount, setIsAddingAccount] = useState(false);
    const [newAccountName, setNewAccountName] = useState("");

    // Vault actions for mutations
    const updateAccount = useVaultAction((state, id: string, data: Partial<Account>) => {
        const existing = state.accounts[id];
        if (existing) {
            Object.assign(existing, data);
        }
    });

    const addAccount = useVaultAction((state, data: AccountInput) => {
        state.accounts[data.id] = data as (typeof state.accounts)[string];
    });

    const deleteAccount = useVaultAction((state, id: string) => {
        // FR-013: Prevent deletion of last account
        const activeAccounts = Object.values(state.accounts).filter(
            (a): a is Account => typeof a === "object" && !a.deletedAt
        );
        if (activeAccounts.length <= 1) {
            // Cannot delete last account - validation happens in UI
            return;
        }
        const account = state.accounts[id];
        if (account) {
            account.deletedAt = Temporal.Now.instant();
        }
    });

    // Sort accounts by name
    const sortedAccounts = useMemo(() => {
        return Object.values(accounts)
            .filter((acc): acc is Account => typeof acc === "object")
            .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    }, [accounts]);

    // Handle toggle expand
    const handleToggleExpand = useCallback((accountId: string) => {
        setExpandedAccountId((prev) => (prev === accountId ? null : accountId));
    }, []);

    // Handle update
    const handleUpdate = useCallback(
        (id: string, data: Partial<Account>) => {
            updateAccount(id, data);
        },
        [updateAccount]
    );

    // Handle delete
    const handleDelete = useCallback(
        (id: string) => {
            deleteAccount(id);
            if (expandedAccountId === id) {
                setExpandedAccountId(null);
            }
        },
        [deleteAccount, expandedAccountId]
    );

    // Handle add new account
    const handleAddAccount = useCallback(() => {
        const name = newAccountName.trim();
        if (!name) return;

        // Filter out $cid property from people keys (loro-mirror injects it)
        const personIds = Object.keys(people).filter((k) => k !== "$cid");
        const defaultOwnerships = personIds.length > 0 ? createEqualOwnerships(personIds) : {};

        const newAccount = {
            id: crypto.randomUUID(),
            name,
            accountType: "checking",
            currency: "", // Empty string = inherit from vault default
            balance: 0,
            ownerships: defaultOwnerships
        };

        addAccount(newAccount as AccountInput);
        setNewAccountName("");
        setIsAddingAccount(false);
    }, [newAccountName, people, addAccount]);

    // Handle cancel add
    const handleCancelAdd = useCallback(() => {
        setNewAccountName("");
        setIsAddingAccount(false);
    }, []);

    return (
        <div
            className={cn("@container flex flex-col", className)}
            role="table"
            aria-label="Accounts"
        >
            {/* Header */}
            <div
                className={cn(
                    accountColumns,
                    "bg-muted/50 hidden rounded-t-lg border-b py-2 text-sm font-medium @4xl:grid"
                )}
                role="row"
            >
                <div className="w-5 shrink-0" role="columnheader" aria-label="Expand" />
                <div className="min-w-0 flex-1" role="columnheader">
                    Account
                </div>
                <div className="w-28 shrink-0" role="columnheader">
                    Type
                </div>
                <div className="min-w-0" role="columnheader">
                    Currency
                </div>
                <div className="min-w-0" role="columnheader">
                    Owners
                </div>
                <div className="w-28 shrink-0 text-right" role="columnheader">
                    Balance
                </div>
                <div className="w-20 shrink-0" role="columnheader" aria-label="Actions" />
            </div>

            {/* Account rows */}
            <div className="divide-y" role="rowgroup">
                {sortedAccounts.map((account) => (
                    <AccountRow
                        key={account.id}
                        account={account}
                        people={people}
                        vaultDefaultCurrency={defaultCurrency}
                        onUpdate={handleUpdate}
                        onDelete={handleDelete}
                        canDelete={sortedAccounts.length > 1}
                        isExpanded={expandedAccountId === account.id}
                        onToggleExpand={() => handleToggleExpand(account.id)}
                    />
                ))}
            </div>

            {/* Add account row */}
            {isAddingAccount ? (
                <div className="flex items-center gap-4 px-3 py-3 @4xl:px-4">
                    <div className="hidden w-5 shrink-0 @4xl:block" />
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                        <Input
                            value={newAccountName}
                            onChange={(e) => setNewAccountName(e.target.value)}
                            placeholder="Account name"
                            className="h-9 max-w-xs"
                            autoFocus
                            onKeyDown={(e) => {
                                if (e.key === "Enter") handleAddAccount();
                                if (e.key === "Escape") handleCancelAdd();
                            }}
                        />
                        <Button onClick={handleAddAccount} size="sm">
                            Add
                        </Button>
                        <Button variant="ghost" size="sm" onClick={handleCancelAdd}>
                            Cancel
                        </Button>
                    </div>
                </div>
            ) : (
                <button
                    type="button"
                    onClick={() => setIsAddingAccount(true)}
                    className="text-muted-foreground hover:bg-accent/50 flex cursor-pointer items-center gap-2 rounded-b-lg px-4 py-3 text-sm transition-colors"
                >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M12 4v16m8-8H4"
                        />
                    </svg>
                    Add account
                </button>
            )}

            {/* Empty state */}
            {sortedAccounts.length === 0 && !isAddingAccount && (
                <div className="py-12 text-center">
                    <div className="text-muted-foreground">
                        <svg
                            className="text-muted-foreground/50 mx-auto h-12 w-12"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                        >
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={1.5}
                                d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
                            />
                        </svg>
                        <h3 className="mt-4 text-lg font-medium">No accounts yet</h3>
                        <p className="mt-1">
                            Add your first account to start tracking transactions.
                        </p>
                    </div>
                    <Button className="mt-6" onClick={() => setIsAddingAccount(true)}>
                        <svg
                            className="mr-2 h-4 w-4"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                        >
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M12 4v16m8-8H4"
                            />
                        </svg>
                        Add Account
                    </Button>
                </div>
            )}
        </div>
    );
}
