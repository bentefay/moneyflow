"use client";

/**
 * Automations Page
 *
 * Page for managing transaction automation rules.
 */

import { FieldRulesManager } from "@/components/features/automations";
import { useActiveVault } from "@/hooks/use-active-vault";

/**
 * Automations management page component.
 */
export default function AutomationsPage() {
    const { activeVault } = useActiveVault();

    return activeVault?.id ? (
        <FieldRulesManager />
    ) : (
        <p className="text-muted-foreground flex h-full items-center justify-center">
            No vault selected. Select or create a vault first.
        </p>
    );
}
