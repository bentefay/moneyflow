"use client";

/**
 * ImportTable
 *
 * Merged table showing raw file data and parsed preview side by side.
 * Updates in real-time as settings change.
 *
 * Layout:
 * - Row number | Raw columns (highlighted when mapped) | Divider | Preview columns (Status, Date, Description, Amount)
 * - Single scroll container for unified scrolling
 */

import { AlertCircle, CheckCircle2, Clock, Copy, Eye, EyeOff } from "lucide-react";
import { useLayoutEffect, useRef, useMemo, useState } from "react";

import { useDateLocale } from "@/components/providers/date-locale-provider";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { getMinorUnitMultiplier } from "@/lib/domain/currency";
import { personPercentField } from "@/lib/import/person-percent";
import type { ImportSummaryStats, PreviewTransaction } from "@/lib/import/types";
import { cn } from "@/lib/utils";
import { formatTransactionDate } from "@/lib/utils/date-format";

import { mappingFields, type ImportPerson } from "./tabs/MappingTab";

// ============================================================================
// Types
// ============================================================================

export interface ImportTableProps {
    people?: readonly ImportPerson[];
    /** Raw CSV/OFX rows (including headers if present) */
    rawRows: string[][];
    /** Column headers for raw data */
    rawHeaders: string[];
    /** Parsed preview transactions */
    previewTransactions: PreviewTransaction[];
    /** Summary statistics */
    stats: ImportSummaryStats;
    /** Whether raw data has headers row */
    hasHeaders: boolean;
    /** Column mapping for highlighting mapped columns */
    columnMappings: Record<string, string>;
    /** Currency code for amount formatting */
    currency?: string;
    /** Whether to show filtered (old) transactions */
    showFiltered?: boolean;
    /** Callback to toggle filtered visibility */
    onToggleFiltered?: () => void;
    /** Change the field assigned to a raw column. */
    onMapColumn?: (index: number, field: string) => void;
    /** Additional CSS classes */
    className?: string;
}

/** Status badge variants */
type RowStatus = PreviewTransaction["status"];

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Get row status based on preview transaction state.
 */
function getRowStatus(tx: PreviewTransaction): RowStatus {
    return tx.status;
}

/**
 * Get status icon and color for a row.
 */
function getStatusDisplay(status: RowStatus): {
    icon: typeof CheckCircle2;
    color: string;
    label: string;
} {
    switch (status) {
        case "valid":
            return {
                icon: CheckCircle2,
                color: "text-green-600 dark:text-green-400",
                label: "Valid"
            };
        case "invalid":
            return {
                icon: AlertCircle,
                color: "text-destructive",
                label: "Error"
            };
        case "duplicate":
            return {
                icon: Copy,
                color: "text-amber-600 dark:text-amber-400",
                label: "Duplicate"
            };
        case "old-new":
            return {
                icon: Clock,
                color: "text-muted-foreground",
                label: "Old New"
            };
        case "old-duplicate":
            return {
                icon: Clock,
                color: "text-muted-foreground",
                label: "Old Duplicate"
            };
    }
}

/** Whether a row was excluded for being older than the cutoff. */
function isExcludedAsOld(status: RowStatus): boolean {
    return status === "old-new" || status === "old-duplicate";
}

// ============================================================================
// Main Component
// ============================================================================

/**
 * ImportTable component - merged raw + preview table.
 */
export function ImportTable({
    rawRows,
    people = [],
    rawHeaders,
    previewTransactions,
    stats,
    hasHeaders,
    columnMappings,
    currency = "USD",
    showFiltered = true,
    onToggleFiltered,
    onMapColumn,
    className
}: ImportTableProps) {
    // Preview dates read the same way as the transaction grid they are about to become.
    const locale = useDateLocale();

    const mappedFields = new Set(Object.values(columnMappings));

    // Get decimal places for the currency (for amount formatting)
    const multiplier = getMinorUnitMultiplier(currency);
    const decimalPlaces = Math.log10(multiplier);

    // One fixed-layout table keeps both sections and mapping controls on the same scroll axis.
    const displayData = useMemo(() => {
        const byIndex = new Map(previewTransactions.map((tx) => [tx.rowIndex, tx]));
        return rawRows.flatMap((rawRow, index) => {
            if (hasHeaders && index === 0) return [];
            const preview = byIndex.get(index);
            if (!showFiltered && preview && isExcludedAsOld(preview.status)) return [];
            return [{ rowIndex: index - Number(hasHeaders), rawRow, preview }];
        });
    }, [rawRows, previewTransactions, hasHeaders, showFiltered]);
    const [scrollTop, setScrollTop] = useState(0);
    const rowHeight = 32;
    const overscan = 6;
    const viewport = useRef<HTMLDivElement>(null);
    const [height, setHeight] = useState(0);
    useLayoutEffect(() => {
        const element = viewport.current;
        if (!element) return;
        const measure = () => setHeight(element.clientHeight);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    const visibleCount = Math.ceil(height / rowHeight) + 2 * overscan;
    const start = Math.max(
        0,
        Math.min(Math.floor(scrollTop / rowHeight) - overscan, displayData.length - visibleCount)
    );
    const end = Math.min(start + visibleCount, displayData.length);

    // Both old categories are excluded for age, so the visibility toggle covers
    // them together even though the summary counts them separately.
    const excludedAsOldCount = stats.oldNewCount + stats.oldDuplicateCount;

    // Calculate number of columns for each section
    const rawColCount = rawHeaders.length;
    const fields = mappingFields(people);
    const splitPeople = people.filter((person) => mappedFields.has(personPercentField(person.id)));
    const showSplit = splitPeople.length > 0;
    const previewColCount = showSplit ? 5 : 4;

    return (
        <div className={cn("flex flex-col", className)}>
            {/* Filtered toggle */}
            {excludedAsOldCount > 0 && onToggleFiltered && (
                <div className="text-muted-foreground mb-2 flex items-center justify-end gap-2 text-xs">
                    <button
                        type="button"
                        onClick={onToggleFiltered}
                        className="hover:text-foreground flex items-center gap-1 transition-colors"
                    >
                        {showFiltered ? (
                            <>
                                <Eye className="h-3.5 w-3.5" />
                                Showing {excludedAsOldCount} old transactions
                            </>
                        ) : (
                            <>
                                <EyeOff className="h-3.5 w-3.5" />
                                Hiding {excludedAsOldCount} old transactions
                            </>
                        )}
                    </button>
                </div>
            )}

            {/* Merged table container */}
            <div
                ref={viewport}
                role="region"
                aria-label="Import preview"
                tabIndex={0}
                onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
                className="bg-background min-h-0 flex-1 overflow-auto rounded-lg border [contain:size]"
            >
                <table
                    className="w-full table-fixed text-sm"
                    style={{ minWidth: rawColCount * 160 + 580 + (showSplit ? 192 : 0) }}
                >
                    <colgroup>
                        <col className="w-16" />
                        {rawHeaders.map((_, index) => (
                            <col key={index} />
                        ))}
                        <col className="w-px" />
                        <col className="w-16" />
                        <col className="w-32" />
                        <col className="w-48" />
                        <col className="w-32" />
                        {showSplit && <col className="w-48" />}
                    </colgroup>
                    <thead className="bg-muted sticky top-0 z-10">
                        {/* Section header row */}
                        <tr className="border-b">
                            <th className="bg-muted" />
                            <th
                                colSpan={rawColCount}
                                className="text-muted-foreground bg-muted px-2 py-1 text-center text-xs font-semibold tracking-wider uppercase"
                            >
                                Raw
                            </th>
                            <th className="bg-border w-px" />
                            <th
                                colSpan={previewColCount}
                                className="text-muted-foreground bg-muted/50 px-2 py-1 text-center text-xs font-semibold tracking-wider uppercase"
                            >
                                Preview
                            </th>
                        </tr>
                        {/* Column headers row */}
                        <tr>
                            {/* Row number */}
                            <th className="text-muted-foreground bg-muted w-10 border-r px-2 py-1.5 text-left text-xs font-medium">
                                #
                            </th>
                            {/* Raw data headers */}
                            {rawHeaders.map((header, idx) => (
                                <th
                                    key={`raw-${idx}`}
                                    className={cn(
                                        "px-2 py-1.5 text-left text-xs font-medium whitespace-nowrap",
                                        columnMappings[idx] != null
                                            ? "text-foreground bg-primary/10"
                                            : "text-muted-foreground"
                                    )}
                                >
                                    <div className="truncate" title={header}>
                                        {header}
                                    </div>
                                    {onMapColumn && (
                                        <select
                                            aria-label={`Map column ${idx + 1}: ${header}`}
                                            className="bg-background mt-1 h-7 w-full rounded border px-1"
                                            value={columnMappings[idx] ?? "__ignore__"}
                                            onChange={(event) =>
                                                onMapColumn(idx, event.target.value)
                                            }
                                        >
                                            {fields.map((field) => (
                                                <option key={field.id} value={field.id}>
                                                    {field.label}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </th>
                            ))}
                            {/* Divider column */}
                            <th className="bg-border w-px" />
                            {/* Preview headers */}
                            <th className="text-muted-foreground bg-muted/50 w-10 px-2 py-1.5 text-left text-xs font-medium">
                                Status
                            </th>
                            <th className="text-muted-foreground bg-muted/50 px-2 py-1.5 text-left text-xs font-medium">
                                Date
                            </th>
                            <th className="text-muted-foreground bg-muted/50 px-2 py-1.5 text-left text-xs font-medium">
                                Description
                            </th>
                            <th className="text-muted-foreground bg-muted/50 px-2 py-1.5 text-right text-xs font-medium">
                                Amount
                            </th>
                            {showSplit && (
                                <th className="text-muted-foreground bg-muted/50 px-2 py-1.5 text-left text-xs font-medium">
                                    Split
                                </th>
                            )}
                        </tr>
                    </thead>
                    <tbody className="divide-border/50 divide-y">
                        {start > 0 && (
                            <tr aria-hidden="true">
                                <td
                                    colSpan={rawColCount + 2 + previewColCount}
                                    className="p-0"
                                    style={{ height: start * rowHeight }}
                                />
                            </tr>
                        )}
                        {displayData.slice(start, end).map(({ rowIndex, rawRow, preview }) => {
                            const status = preview ? getRowStatus(preview) : null;
                            const statusDisplay = status ? getStatusDisplay(status) : null;
                            const isExcluded =
                                status != null &&
                                (isExcludedAsOld(status) || status === "duplicate");

                            const splitLabel =
                                splitPeople
                                    .flatMap((person) => {
                                        const share = preview?.allocations?.[person.id];
                                        return share == null
                                            ? []
                                            : [person.name + " " + share + "%"];
                                    })
                                    .join(" · ") || "—";
                            return (
                                <tr
                                    key={rowIndex}
                                    style={{ height: rowHeight }}
                                    className={cn(
                                        "transition-colors",
                                        isExcluded ? "bg-muted/20 opacity-50" : "hover:bg-muted/30"
                                    )}
                                >
                                    {/* Row number */}
                                    <td className="text-muted-foreground border-r px-2 py-1 text-xs tabular-nums">
                                        {rowIndex + 1}
                                    </td>
                                    {/* Raw data cells */}
                                    {rawHeaders.map((_, cellIdx) => {
                                        const cell = rawRow[cellIdx];
                                        return (
                                            <td
                                                key={`raw-${cellIdx}`}
                                                className={cn(
                                                    "max-w-[150px] truncate px-2 py-1",
                                                    columnMappings[cellIdx] != null &&
                                                        "bg-primary/5"
                                                )}
                                                title={cell}
                                            >
                                                <span className="font-mono text-xs whitespace-nowrap">
                                                    {cell || "—"}
                                                </span>
                                            </td>
                                        );
                                    })}
                                    {/* Divider */}
                                    <td className="bg-border w-px" />
                                    {/* Preview cells */}
                                    <td className="bg-muted/10 px-2 py-1">
                                        {statusDisplay ? (
                                            <TooltipProvider>
                                                <Tooltip>
                                                    <TooltipTrigger asChild>
                                                        <div
                                                            className={cn(
                                                                "flex items-center",
                                                                statusDisplay.color
                                                            )}
                                                        >
                                                            <statusDisplay.icon className="h-4 w-4" />
                                                        </div>
                                                    </TooltipTrigger>
                                                    <TooltipContent
                                                        side="right"
                                                        className="max-w-xs"
                                                    >
                                                        <p className="font-medium">
                                                            {statusDisplay.label}
                                                        </p>
                                                        {preview?.validationErrors &&
                                                            preview.validationErrors.length > 0 && (
                                                                <ul className="text-destructive mt-1 text-xs">
                                                                    {preview.validationErrors.map(
                                                                        (
                                                                            err: string,
                                                                            i: number
                                                                        ) => (
                                                                            <li key={i}>• {err}</li>
                                                                        )
                                                                    )}
                                                                </ul>
                                                            )}
                                                        {preview?.status === "duplicate" &&
                                                            preview.duplicateOf && (
                                                                <p className="mt-1 text-xs">
                                                                    Matches existing transaction
                                                                </p>
                                                            )}
                                                    </TooltipContent>
                                                </Tooltip>
                                            </TooltipProvider>
                                        ) : (
                                            <span className="text-muted-foreground">—</span>
                                        )}
                                    </td>
                                    <td className="bg-muted/10 px-2 py-1 whitespace-nowrap tabular-nums">
                                        {preview?.date ? (
                                            formatTransactionDate(preview.date, undefined, locale)
                                        ) : (
                                            <span className="text-muted-foreground">—</span>
                                        )}
                                    </td>
                                    <td
                                        className="bg-muted/10 max-w-[200px] truncate px-2 py-1 whitespace-nowrap"
                                        title={preview?.description}
                                    >
                                        {preview?.description || (
                                            <span className="text-muted-foreground">—</span>
                                        )}
                                    </td>
                                    <td
                                        className={cn(
                                            "bg-muted/10 px-2 py-1 text-right whitespace-nowrap tabular-nums",
                                            preview?.amount !== null &&
                                                preview?.amount !== undefined &&
                                                preview.amount < 0
                                                ? "text-destructive"
                                                : "text-green-600 dark:text-green-400"
                                        )}
                                    >
                                        {preview?.amount !== null &&
                                        preview?.amount !== undefined ? (
                                            <span>
                                                {preview.amount < 0 ? "−" : "+"}
                                                {Math.abs(preview.amount / multiplier).toFixed(
                                                    decimalPlaces
                                                )}
                                            </span>
                                        ) : (
                                            <span className="text-muted-foreground">—</span>
                                        )}
                                    </td>
                                    {showSplit && (
                                        <td className="px-2 text-xs">
                                            <div className="truncate" title={splitLabel}>
                                                {splitLabel}
                                            </div>
                                        </td>
                                    )}
                                </tr>
                            );
                        })}
                        {end < displayData.length && (
                            <tr aria-hidden="true">
                                <td
                                    colSpan={rawColCount + 2 + previewColCount}
                                    className="p-0"
                                    style={{ height: (displayData.length - end) * rowHeight }}
                                />
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
