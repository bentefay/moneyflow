"use client";

/**
 * MappingTab
 *
 * Tab content for mapping CSV columns to transaction fields.
 * Shows available columns with sample values and dropdown to assign target field.
 */

import { AlertCircle, CheckCircle2, Wand2 } from "lucide-react";
import { useCallback, useMemo } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from "@/components/ui/select";
import { amountColumns, isAmountField, mapImportColumn } from "@/lib/import/amount-columns";
import { detectColumnMappingsFromValues } from "@/lib/import/detection";
import { personPercentField } from "@/lib/import/person-percent";
import { cn } from "@/lib/utils";

// ============================================================================
// Types
// ============================================================================

/** Target fields that can be mapped to */
export const TARGET_FIELDS = [
    { id: "date", label: "Date", required: true },
    { id: "credit", label: "Credit (Absolute Value)", required: false },
    { id: "debit", label: "Debit (Absolute Value)", required: false },
    { id: "amount", label: "Amount (− Debit)", required: false },
    { id: "invertedAmount", label: "Amount (− Credit)", required: false },
    { id: "description", label: "Description", required: false },
    { id: "merchant", label: "Merchant", required: false },
    { id: "memo", label: "Memo", required: false },
    { id: "checkNumber", label: "Check Number", required: false },
    { id: "balance", label: "Balance", required: false },
    { id: "__ignore__", label: "(Ignore)", required: false }
] as const;

export type TargetFieldId = (typeof TARGET_FIELDS)[number]["id"];

export type ImportPerson = { id: string; name: string };
export function mappingFields(people: readonly ImportPerson[]) {
    return [
        ...TARGET_FIELDS,
        ...people.map((person) => ({
            id: personPercentField(person.id),
            label: person.name + " %",
            required: false
        }))
    ];
}

export interface MappingTabProps {
    people?: readonly ImportPerson[];
    /** Column headers from the raw file */
    availableHeaders: string[];
    /**
     * Every data row, with any header row already removed.
     *
     * The whole set rather than a sample: auto-detection reads the full column
     * to tell a day-first date column from a month-first one, and a sample of
     * the opening rows can be uniformly ambiguous while the column is not.
     */
    dataRows: string[][];
    /**
     * Whether `availableHeaders` are the file's own names rather than
     * synthesised "Column N" placeholders.
     *
     * Auto-detection consults header names to break ties its values cannot, so
     * it must be able to tell a real header from a placeholder.
     */
    hasRealHeaders: boolean;
    /** Current column mappings (columnIndex as string -> field name) */
    columnMappings: Record<string, string>;
    /** Callback when mappings change */
    onMappingsChange: (mappings: Record<string, string>) => void;
    /** Additional CSS classes */
    className?: string;
}

// ============================================================================
// Main Component
// ============================================================================

/**
 * MappingTab component.
 */
export function MappingTab({
    people = [],
    availableHeaders,
    dataRows,
    hasRealHeaders,
    columnMappings,
    onMappingsChange,
    className
}: MappingTabProps) {
    // Track which target fields are already used
    const usedFields = useMemo(
        () => new Set(Object.values(columnMappings).filter((f) => f !== "__ignore__")),
        [columnMappings]
    );

    // Check for missing required fields
    const missingRequired: string[] = TARGET_FIELDS.filter(
        (field) => field.required && !usedFields.has(field.id)
    ).map((field) => field.label);
    if (amountColumns(columnMappings).length === 0) missingRequired.push("Amount, Debit or Credit");

    const handleMappingChange = useCallback(
        (columnIndex: number, fieldId: string) => {
            onMappingsChange(mapImportColumn(columnMappings, columnIndex, fieldId));
        },
        [columnMappings, onMappingsChange]
    );

    // Auto-detect all mappings.
    //
    // Runs the SAME detection the file load runs, on the same rows and with the
    // same header evidence, so the two cannot answer differently. Matching on
    // header names alone here - as this once did - made the button disagree
    // with the load: on a headerless file the names are synthesised, so a click
    // returned nothing and WIPED the mappings detection had already got right.
    const handleAutoDetect = useCallback(() => {
        onMappingsChange(
            detectColumnMappingsFromValues(dataRows, hasRealHeaders ? availableHeaders : [])
        );
    }, [dataRows, hasRealHeaders, availableHeaders, onMappingsChange]);

    // Get sample values for a column, for the preview line under its name.
    const getSampleValues = useCallback(
        (columnIndex: number): string[] => {
            return dataRows
                .slice(0, 3)
                .map((row) => row[columnIndex] ?? "")
                .filter((v) => v.trim());
        },
        [dataRows]
    );

    return (
        <div className={cn("space-y-4", className)}>
            {/* Header */}
            <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                <Label>Column Mappings</Label>
                <Button type="button" variant="outline" size="sm" onClick={handleAutoDetect}>
                    <Wand2 className="mr-1.5 h-4 w-4" />
                    Auto-detect
                </Button>
                <p className="text-muted-foreground col-span-2 text-sm">
                    Map one or more columns. Credits always add, debits always subtract. Amount uses
                    the sign you choose. The preview shows the total.{" "}
                    {people.length > 0 &&
                        "Map one column per person for splits. Enter 40 or 40% for a 40% share."}
                </p>
            </div>

            {/* Missing required fields warning */}
            {missingRequired.length > 0 && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>
                        Required fields not mapped:{" "}
                        <span className="font-medium">{missingRequired.join(", ")}</span>
                    </span>
                </div>
            )}

            {/* All required fields mapped */}
            {missingRequired.length === 0 && (
                <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800 dark:border-green-800 dark:bg-green-950/30 dark:text-green-200">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>All required fields mapped</span>
                </div>
            )}

            {/* Column list */}
            <div className="bg-card space-y-3 rounded-lg border p-3">
                {availableHeaders.map((header, idx) => {
                    const key = idx.toString();
                    const currentMapping = columnMappings[key] ?? "__none__";
                    const samples = getSampleValues(idx);

                    return (
                        <div
                            key={idx}
                            className="flex flex-col gap-2 border-b pb-3 last:border-0 last:pb-0"
                        >
                            <div className="flex items-center justify-between gap-4 max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
                                <div className="min-w-0 flex-1">
                                    <div className="truncate text-sm font-medium" title={header}>
                                        {header}
                                    </div>
                                    {samples.length > 0 && (
                                        <div
                                            className="text-muted-foreground truncate text-xs"
                                            title={samples.join(" | ")}
                                        >
                                            {samples.slice(0, 2).join(" | ")}
                                            {samples.length > 2 && "..."}
                                        </div>
                                    )}
                                </div>
                                <Select
                                    value={currentMapping}
                                    onValueChange={(v) => handleMappingChange(idx, v)}
                                >
                                    <SelectTrigger className="w-full sm:w-[175px]">
                                        <SelectValue placeholder="Not mapped" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="__none__">Not mapped</SelectItem>
                                        {mappingFields(people).map((field) => {
                                            const isUsed =
                                                !isAmountField(field.id) &&
                                                usedFields.has(field.id) &&
                                                currentMapping !== field.id;
                                            return (
                                                <SelectItem
                                                    key={field.id}
                                                    value={field.id}
                                                    disabled={isUsed && field.id !== "__ignore__"}
                                                >
                                                    <div className="flex items-center gap-2">
                                                        <span>{field.label}</span>
                                                        {field.required && (
                                                            <Badge
                                                                variant="secondary"
                                                                className="px-1 py-0 text-[10px]"
                                                            >
                                                                Required
                                                            </Badge>
                                                        )}
                                                    </div>
                                                </SelectItem>
                                            );
                                        })}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
