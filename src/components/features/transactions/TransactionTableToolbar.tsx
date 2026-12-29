"use client";

/**
 * Transaction Table Toolbar
 *
 * Info bar above the transaction table showing counts and an "Add transaction" button.
 */

import { PanelRight, Plus, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { ShortcutTooltip } from "@/components/features/commands";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { TRANSACTION_COMMANDS } from "@/lib/commands";
import { cn } from "@/lib/utils";

export interface TransactionTableToolbarProps {
    /** Callback when "Add transaction" is clicked */
    onAddClick: () => void;
    /** Whether the persistent transaction inspector is open. */
    inspectorOpen: boolean;
    /** Opens or closes the persistent transaction inspector. */
    onInspectorOpenChange: (open: boolean) => void;
    /** Shows a closed-panel badge while an automation proposal is pending. */
    automationPending?: boolean;
    /** Shows an amber closed-panel dot when a rule's value differs from the active transaction. */
    automationDrift?: boolean;
    /** Number of selected transactions */
    selectedCount?: number;
    /** Total number of transactions (after filtering) */
    totalCount?: number;
    /** Whether filters are currently active */
    isFiltered?: boolean;
    mobileFilters?: {
        controls: ReactNode;
        popup: "closed" | "filters" | "search";
        onPopupChange: (popup: "closed" | "filters" | "search") => void;
    };
    /** Additional CSS classes */
    className?: string;
}

/**
 * Toolbar above the transaction table with add button and counts.
 */
export function TransactionTableToolbar({
    onAddClick,
    inspectorOpen,
    onInspectorOpenChange,
    automationPending = false,
    automationDrift = false,
    selectedCount = 0,
    totalCount = 0,
    isFiltered = false,
    mobileFilters,
    className
}: TransactionTableToolbarProps) {
    const pendingWhileClosed = automationPending && !inspectorOpen;
    // Pending outranks drift: a pending proposal is the user's own unfinished work. Drift gets no live
    // announcement because it changes with every row the cursor moves to.
    const driftWhileClosed = automationDrift && !inspectorOpen && !pendingWhileClosed;
    const inspectorLabel = pendingWhileClosed
        ? "Inspector, automation proposal pending"
        : driftWhileClosed
          ? "Inspector, a rule differs from this transaction"
          : "Inspector";
    const previousPendingWhileClosed = useRef(pendingWhileClosed);
    const [pendingAnnouncement, setPendingAnnouncement] = useState("");
    useEffect(() => {
        if (!previousPendingWhileClosed.current && pendingWhileClosed) {
            setPendingAnnouncement("Automation proposal pending in Inspector.");
        } else if (previousPendingWhileClosed.current && !pendingWhileClosed) {
            setPendingAnnouncement("");
        }
        previousPendingWhileClosed.current = pendingWhileClosed;
    }, [pendingWhileClosed]);

    const addButton = (
        <ShortcutTooltip
            label="Add transaction"
            shortcut={TRANSACTION_COMMANDS.addTransaction.shortcut}
        >
            <Button
                aria-label="Add transaction"
                variant={mobileFilters ? "default" : "ghost"}
                size="sm"
                onClick={onAddClick}
                className={
                    mobileFilters
                        ? "h-[44px] gap-1 px-3"
                        : "text-muted-foreground hover:text-foreground gap-2"
                }
                data-testid="add-transaction-button"
            >
                <Plus className="h-4 w-4" />
                <span>{mobileFilters ? "Add" : "Add transaction"}</span>
            </Button>
        </ShortcutTooltip>
    );
    return (
        <div
            className={cn(
                "flex min-w-0 items-center",
                mobileFilters
                    ? "gap-1.5 px-3"
                    : "bg-muted/30 flex-wrap gap-x-2 gap-y-1 border-b px-4 py-2",
                className
            )}
            data-testid="transaction-table-toolbar"
        >
            {mobileFilters ? (
                <>
                    <Popover
                        open={mobileFilters.popup !== "closed"}
                        onOpenChange={(open) =>
                            mobileFilters.onPopupChange(open ? "filters" : "closed")
                        }
                    >
                        <PopoverTrigger asChild>
                            <Button
                                type="button"
                                aria-label="Filters"
                                aria-description={isFiltered ? "Filters active" : undefined}
                                variant={isFiltered ? "default" : "outline"}
                                className="h-[44px] gap-1.5 px-2"
                            >
                                <SlidersHorizontal />
                                Filters
                                {isFiltered && <span className="size-2 rounded-full bg-teal-400" />}
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent
                            aria-label="Filter transactions"
                            align="start"
                            collisionPadding={12}
                            sideOffset={8}
                            onOpenAutoFocus={(event) => {
                                if (mobileFilters.popup !== "search") event.preventDefault();
                            }}
                            className="grid max-h-[var(--radix-popover-content-available-height)] w-[min(25rem,calc(100vw-24px))] gap-4 overflow-auto rounded-xl shadow-xl [&_input]:text-[16px]"
                        >
                            {mobileFilters.controls}
                            <Button
                                type="button"
                                className="h-[44px]"
                                onClick={() => mobileFilters.onPopupChange("closed")}
                            >
                                Show {totalCount}{" "}
                                {totalCount === 1 ? "transaction" : "transactions"}
                            </Button>
                        </PopoverContent>
                    </Popover>
                    <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm tabular-nums">
                        {selectedCount > 0 ? (
                            selectedCount + " selected"
                        ) : (
                            <>
                                {totalCount}{" "}
                                <span className="min-[360px]:hidden">
                                    {totalCount === 1 ? "row" : "rows"}
                                </span>
                                <span className="hidden min-[360px]:inline">
                                    {totalCount === 1 ? "transaction" : "transactions"}
                                </span>
                            </>
                        )}
                    </span>
                </>
            ) : (
                <>
                    {addButton}
                    <span className="text-muted-foreground ml-auto min-w-0 text-right text-sm">
                        {totalCount} transaction{totalCount !== 1 ? "s" : ""}
                        {isFiltered && " (filtered)"}
                        {selectedCount > 0 && (
                            <span className="text-foreground ml-2 font-medium">
                                · {selectedCount} selected
                            </span>
                        )}
                    </span>
                </>
            )}
            <ShortcutTooltip
                label={inspectorOpen ? "Close inspector" : "Open inspector"}
                shortcut={TRANSACTION_COMMANDS.toggleInspector.shortcut}
            >
                <Button
                    aria-controls="transaction-inspector"
                    aria-expanded={inspectorOpen}
                    aria-label={inspectorLabel}
                    className={
                        mobileFilters
                            ? "relative size-[44px] p-0"
                            : "text-muted-foreground hover:text-foreground gap-2"
                    }
                    data-testid="transaction-inspector-toggle"
                    onClick={() => onInspectorOpenChange(!inspectorOpen)}
                    size="sm"
                    type="button"
                    variant={mobileFilters && inspectorOpen ? "secondary" : "ghost"}
                >
                    <PanelRight className="h-4 w-4" />
                    {!mobileFilters && <span>Inspector</span>}
                    {pendingWhileClosed ? (
                        <span
                            aria-hidden="true"
                            className="bg-primary size-2 rounded-full max-md:absolute max-md:top-1 max-md:right-1"
                            data-testid="transaction-inspector-automation-badge"
                            title="Automation proposal pending"
                        />
                    ) : null}
                    {driftWhileClosed ? (
                        <span
                            aria-hidden="true"
                            className="size-2 rounded-full bg-amber-500 max-md:absolute max-md:top-1 max-md:right-1 dark:bg-amber-400"
                            data-testid="transaction-inspector-drift-badge"
                            title="A rule differs from this transaction"
                        />
                    ) : null}
                </Button>
            </ShortcutTooltip>
            <span
                aria-atomic="true"
                className="sr-only"
                data-testid="transaction-inspector-automation-status"
                role="status"
            >
                {pendingAnnouncement}
            </span>

            {mobileFilters && addButton}
        </div>
    );
}
