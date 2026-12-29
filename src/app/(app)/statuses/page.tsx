"use client";

/**
 * Statuses Page
 *
 * Page for managing transaction statuses and their behaviors.
 */

import { StatusesTable } from "@/components/features/statuses";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useActiveVault } from "@/hooks/use-active-vault";

/**
 * Statuses management page component.
 */
export default function StatusesPage() {
    const { activeVault } = useActiveVault();

    return (
        <div className="flex h-full flex-col">
            {/* Page header */}
            <div className="border-b px-3 py-4 md:px-6">
                <h1 className="text-2xl font-semibold">Statuses</h1>
                <p className="text-muted-foreground mt-1 text-sm">
                    Create custom statuses for your transactions. Use the &quot;Treat as Paid&quot;
                    behavior to include transactions in settlement calculations.
                </p>
            </div>

            {/* Statuses table */}
            <div className="flex-1 overflow-auto px-3 py-6 md:px-6">
                {activeVault?.id ? (
                    <Card>
                        <CardHeader>
                            <CardTitle>Transaction Statuses</CardTitle>
                            <CardDescription>
                                Manage how transactions are categorized and tracked.
                            </CardDescription>
                        </CardHeader>
                        <CardContent>
                            <StatusesTable />
                        </CardContent>
                    </Card>
                ) : (
                    <div className="flex h-full items-center justify-center">
                        <p className="text-muted-foreground">
                            No vault selected. Select or create a vault first.
                        </p>
                    </div>
                )}
            </div>
        </div>
    );
}
