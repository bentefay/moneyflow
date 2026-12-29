"use client";

/**
 * Statuses Page
 *
 * Page for managing transaction statuses and their behaviors.
 */

import { StatusesTable } from "@/components/features/statuses";
import { useActiveVault } from "@/hooks/use-active-vault";

/**
 * Statuses management page component.
 */
export default function StatusesPage() {
    const { activeVault } = useActiveVault();

    return activeVault?.id ? (
        <StatusesTable />
    ) : (
        <p className="text-muted-foreground flex h-full items-center justify-center">
            No vault selected. Select or create a vault first.
        </p>
    );
}
