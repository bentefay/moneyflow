/**
 * Accounts Page
 *
 * Main accounts view with inline editing, ownership management,
 * and real-time collaborative sync.
 */

import { AccountsTable } from "@/components/features/accounts";

/**
 * Accounts page component.
 */
export default function AccountsPage() {
    return (
        <div className="flex h-full min-w-0 flex-col">
            {/* Page header */}
            <div className="border-b px-3 py-4 md:px-6">
                <h1 className="text-2xl font-semibold">Accounts</h1>
                <p className="text-muted-foreground mt-1 text-sm">
                    Manage your financial accounts and ownership percentages.
                </p>
            </div>

            {/* Accounts table */}
            <div className="min-h-0 flex-1 overflow-auto md:p-6">
                <AccountsTable className="max-w-6xl md:rounded-lg md:border" />
            </div>
        </div>
    );
}
