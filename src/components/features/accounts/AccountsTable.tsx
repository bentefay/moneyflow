"use client";

/**
 * AccountsTable Component
 *
 * Table displaying all accounts with inline editing and ownership management.
 * Connects to Loro state for real-time sync.
 */

import { CreditCard } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Temporal } from "temporal-polyfill";

import {
    useActiveAccounts,
    useActivePeople,
    useVaultAction,
    useVaultPreferences
} from "@/lib/crdt/context";
import type { Account, AccountInput } from "@/lib/crdt/schema";
import { cn } from "@/lib/utils";

import { AccountRow, accountColumns } from "./AccountRow";

export interface AccountsTableProps {
    /** Account creation form shown in place of the next saved row. */
    children?: ReactNode;
    /** Keep accounts created during this visit ahead of the alphabetical list. */
    orderRows: (accounts: Account[]) => readonly Account[];
    /** Additional CSS classes */
    className?: string;
}

/**
 * Accounts table with inline editing and real-time sync.
 */
export function AccountsTable({ children, className, orderRows }: AccountsTableProps) {
    const accounts = useActiveAccounts();
    const people = useActivePeople();
    const preferences = useVaultPreferences();

    // Get vault default currency (fallback to USD)
    const defaultCurrency = preferences?.defaultCurrency ?? "USD";

    // Vault actions for mutations
    const updateAccount = useVaultAction((state, id: string, data: Partial<AccountInput>) => {
        const existing = state.accounts[id];
        if (existing) {
            Object.assign(existing, data);
        }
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
                <div className="w-[44px]" role="columnheader" aria-label="Actions" />
            </div>

            {/* Account rows */}
            <div className="divide-y" role="rowgroup">
                {children && (
                    <div role="row">
                        <div role="cell" aria-colspan={6}>
                            {children}
                        </div>
                    </div>
                )}
                {orderRows(sortedAccounts).map((account) => (
                    <AccountRow
                        key={account.id}
                        account={account}
                        people={people}
                        vaultDefaultCurrency={defaultCurrency}
                        onUpdate={updateAccount}
                        onDelete={deleteAccount}
                        canDelete={sortedAccounts.length > 1}
                    />
                ))}
            </div>

            {!children && sortedAccounts.length === 0 && (
                <div role="row">
                    <div role="cell" className="text-muted-foreground py-12 text-center">
                        <CreditCard
                            aria-hidden="true"
                            className="mx-auto size-10 text-violet-500"
                        />
                        <h2 className="text-foreground mt-4 text-lg font-medium">
                            No accounts yet
                        </h2>
                        <p className="mt-1">
                            Add your first account to start tracking transactions.
                        </p>
                    </div>
                </div>
            )}
        </div>
    );
}
