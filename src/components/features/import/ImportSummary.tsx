/**
 * ImportSummary
 *
 * Displays summary statistics for the import preview:
 * - Total rows in file
 * - Valid transactions (will be imported)
 * - Rows with errors
 * - Duplicate transactions
 * - Filtered (old) transactions
 */

import { AlertCircle, CheckCircle2, Clock, Copy, FileText } from "lucide-react";

import type { ImportSummaryStats } from "@/lib/import/types";
import { cn } from "@/lib/utils";

// ============================================================================
// Types
// ============================================================================

export interface ImportSummaryProps {
    /** Import statistics */
    stats: ImportSummaryStats;
    /** Whether import can proceed (has valid transactions) */
    canImport: boolean;
    /** Whether an account needs to be selected (CSV files) */
    needsAccountSelection?: boolean;
    /** Name of the selected account for display */
    selectedAccountName?: string | null;
    /** Additional CSS classes */
    className?: string;
}

// ============================================================================
// Helper Components
// ============================================================================

interface StatCardProps {
    label: string;
    value: number;
    icon: typeof CheckCircle2;
    iconColor: string;
    bgColor?: string;
    detail?: string;
}

function StatCard({ label, value, icon: Icon, iconColor, bgColor, detail }: StatCardProps) {
    return (
        <div
            className={cn(
                "flex items-center gap-2 rounded-lg border px-2 py-1 transition-colors",
                bgColor || "bg-card"
            )}
        >
            <div className={cn("hidden xl:block", iconColor)}>
                <Icon className="h-4 w-4" />
            </div>
            <div className="flex flex-wrap items-center gap-x-2">
                <span className="text-base font-semibold tabular-nums">{value}</span>
                <span className="text-muted-foreground text-xs">{label}</span>
                {detail && (
                    <span className="text-muted-foreground/70 mt-0.5 text-xs">{detail}</span>
                )}
            </div>
        </div>
    );
}

// ============================================================================
// Main Component
// ============================================================================

/**
 * ImportSummary component.
 */
export function ImportSummary({
    stats,
    canImport,
    needsAccountSelection,
    selectedAccountName,
    className
}: ImportSummaryProps) {
    const { totalRows, validCount, errorCount, duplicateCount, oldNewCount, oldDuplicateCount } =
        stats;

    // Calculate what will actually be imported:
    // Valid + Duplicates are imported (duplicates get duplicateOf set)
    // Both old categories are skipped, errors are always skipped
    const willImportCount = validCount + duplicateCount;
    const excludedAsOldCount = oldNewCount + oldDuplicateCount;

    return (
        <div className={cn("space-y-2", className)}>
            {/* Primary stats */}
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-[repeat(3,auto)_repeat(3,1fr)]">
                <StatCard
                    label="Total Rows"
                    value={totalRows}
                    icon={FileText}
                    iconColor="text-foreground"
                />
                <StatCard
                    label="Valid"
                    value={validCount}
                    icon={CheckCircle2}
                    iconColor="text-green-600 dark:text-green-400"
                />
                <StatCard
                    label="Errors"
                    value={errorCount}
                    icon={AlertCircle}
                    iconColor="text-destructive"
                    bgColor={errorCount > 0 ? "bg-destructive/5 border-destructive/20" : undefined}
                />
                {/* The parenthetical qualifiers are load-bearing: they are what
                    tell the user whether a category is imported or excluded. */}
                <StatCard
                    label="Duplicates (will be marked)"
                    value={duplicateCount}
                    icon={Copy}
                    iconColor="text-amber-600 dark:text-amber-400"
                />
                <StatCard
                    label="Old New (excluded)"
                    value={oldNewCount}
                    icon={Clock}
                    iconColor="text-muted-foreground"
                />
                <StatCard
                    label="Old Duplicates (excluded)"
                    value={oldDuplicateCount}
                    icon={Clock}
                    iconColor="text-muted-foreground"
                />
            </div>

            {/* Import summary message */}
            <div
                className={cn(
                    "rounded-lg border px-3 py-1.5",
                    canImport
                        ? "border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950/30"
                        : "border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30"
                )}
            >
                {canImport ? (
                    <p className="text-sm text-green-800 dark:text-green-200">
                        <span className="font-medium">{willImportCount}</span> transaction
                        {willImportCount !== 1 ? "s" : ""} will be imported
                        {selectedAccountName && (
                            <>
                                {" "}
                                into <span className="font-semibold">{selectedAccountName}</span>
                            </>
                        )}
                        {duplicateCount > 0 && (
                            <span className="text-green-700 dark:text-green-300">
                                {" "}
                                (including {duplicateCount} potential duplicate
                                {duplicateCount !== 1 ? "s" : ""})
                            </span>
                        )}
                        {excludedAsOldCount > 0 && (
                            <span className="text-green-700 dark:text-green-300">
                                {" "}
                                ({excludedAsOldCount} old transaction
                                {excludedAsOldCount !== 1 ? "s" : ""} excluded)
                            </span>
                        )}
                    </p>
                ) : (
                    <p className="text-sm text-amber-800 dark:text-amber-200">
                        {needsAccountSelection ? (
                            <>Please select an account to import transactions</>
                        ) : errorCount === totalRows ? (
                            <>
                                No valid transactions found. Please check your column mappings and
                                formatting settings.
                            </>
                        ) : willImportCount === 0 ? (
                            <>
                                No transactions to import.
                                {excludedAsOldCount > 0 && (
                                    <>
                                        {" "}
                                        All {excludedAsOldCount} transaction
                                        {excludedAsOldCount !== 1 ? "s are" : " is"} older than the
                                        cutoff date.
                                    </>
                                )}
                            </>
                        ) : (
                            <>
                                {errorCount > 0 && (
                                    <>
                                        <span className="font-medium">{errorCount}</span> row
                                        {errorCount !== 1 ? "s have" : " has"} errors.{" "}
                                    </>
                                )}
                            </>
                        )}
                    </p>
                )}
            </div>
        </div>
    );
}
