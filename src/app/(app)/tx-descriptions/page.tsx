"use client";

/**
 * Tx Descriptions Page
 *
 * Main view for managing description aliases.
 * Aliases replace raw imported transaction descriptions with curated names.
 */

import { DescriptionAliasesTable } from "@/components/features/description-aliases/DescriptionAliasesTable";
import { useActiveVault } from "@/hooks/use-active-vault";

/**
 * Tx Descriptions page component.
 */
export default function TxDescriptionsPage() {
    const { activeVault } = useActiveVault();

    return activeVault?.id ? (
        <DescriptionAliasesTable />
    ) : (
        <p className="text-muted-foreground flex h-full items-center justify-center">
            No vault selected. Select or create a vault first.
        </p>
    );
}
