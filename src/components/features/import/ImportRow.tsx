"use client";

import { Trash2 } from "lucide-react";
import { Temporal } from "temporal-polyfill";

import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";

export interface ImportData {
    id: string;
    filename: string;
    transactionCount: number;
    createdAt: Temporal.Instant;
    deletedAt?: Temporal.Instant;
}

interface ImportRowProps {
    import_: ImportData;
    onDelete: (id: string) => void;
}

/**
 * Format a Temporal.Instant as a relative date string.
 * Uses Temporal API for date handling.
 */
function formatRelativeDate(instant: Temporal.Instant): string {
    const now = Temporal.Now.instant();
    const nowDate = now.toZonedDateTimeISO(Temporal.Now.timeZoneId()).toPlainDate();
    const thenDate = instant.toZonedDateTimeISO(Temporal.Now.timeZoneId()).toPlainDate();

    const daysDiff = nowDate.since(thenDate).days;

    if (daysDiff === 0) {
        return "today";
    } else if (daysDiff === 1) {
        return "yesterday";
    } else if (daysDiff < 7) {
        return `${daysDiff} days ago`;
    } else if (daysDiff < 30) {
        const weeks = Math.floor(daysDiff / 7);
        return `${weeks} week${weeks > 1 ? "s" : ""} ago`;
    } else if (daysDiff < 365) {
        const months = Math.floor(daysDiff / 30);
        return `${months} month${months > 1 ? "s" : ""} ago`;
    } else {
        // Just show the date for older imports
        return thenDate.toString();
    }
}

/**
 * Renders a single import record row with metadata and delete action.
 *
 * Displays:
 * - Filename
 * - Transaction count
 * - Import date (relative format)
 * - Delete button
 */
export function ImportRow({ import_, onDelete }: ImportRowProps) {
    const formattedDate = formatRelativeDate(import_.createdAt);

    return (
        <TableRow data-testid={`import-row-${import_.id}`}>
            <TableCell className="font-medium wrap-anywhere whitespace-normal">
                {import_.filename}
                <span className="text-muted-foreground mt-1 block text-xs font-normal sm:hidden">
                    {formattedDate} · {import_.transactionCount}{" "}
                    {import_.transactionCount === 1 ? "transaction" : "transactions"}
                </span>
            </TableCell>
            <TableCell className="text-right tabular-nums max-sm:hidden">
                {import_.transactionCount}
            </TableCell>
            <TableCell className="text-muted-foreground max-sm:hidden">{formattedDate}</TableCell>
            <TableCell className="w-[60px] text-right">
                <Button
                    variant="ghost"
                    size="icon"
                    className="size-[44px]"
                    onClick={() => onDelete(import_.id)}
                    aria-label={`Delete import ${import_.filename}`}
                    data-testid={`delete-import-${import_.id}`}
                >
                    <Trash2 className="text-destructive h-4 w-4" />
                </Button>
            </TableCell>
        </TableRow>
    );
}
