/**
 * Accounts Page
 *
 * Main accounts view with inline editing, ownership management,
 * and real-time collaborative sync.
 */

import { AccountsTable } from "@/components/features/accounts";
import { VaultPageHeader } from "@/components/features/VaultPageHeader";

/**
 * Accounts page component.
 */
export default function AccountsPage() {
    return (
        <div className="flex h-full min-w-0 flex-col">
            {/* Page header */}
            <VaultPageHeader
                title="Accounts"
                description="Manage your financial accounts and ownership percentages."
            />

            {/* Accounts table */}
            <div className="min-h-0 flex-1 overflow-auto md:p-6">
                <AccountsTable className="max-w-5xl md:rounded-lg md:border" />
            </div>
        </div>
    );
}
