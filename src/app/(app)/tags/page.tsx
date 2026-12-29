"use client";

/**
 * Tags Page
 *
 * Main tags view for managing hierarchical transaction categories.
 * Supports creating, editing, and organizing tags with parent-child relationships.
 */

import { TagsTable } from "@/components/features/tags";
import { useActiveVault } from "@/hooks/use-active-vault";

/**
 * Tags page component.
 */
export default function TagsPage() {
    const { activeVault } = useActiveVault();

    return activeVault?.id ? (
        <TagsTable />
    ) : (
        <p className="text-muted-foreground flex h-full items-center justify-center">
            No vault selected. Select or create a vault first.
        </p>
    );
}
