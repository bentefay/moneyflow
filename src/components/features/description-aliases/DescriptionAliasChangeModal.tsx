"use client";

import { useCallback, useEffect, useId, useMemo, useRef, type RefCallback } from "react";
import { createPortal } from "react-dom";

import type { TransactionId } from "@/components/features/transactions/table-model";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";

export type DescriptionAliasModalDecision = "one" | "all";

export interface DescriptionAliasModalGridOwner {
    readonly portalRef: RefCallback<HTMLDivElement>;
    readonly transactionId: TransactionId;
}

export interface DescriptionAliasChangeModalProps {
    open: boolean;
    onClose: () => void;
    mode: "change" | "remove";
    onDecision: (decision: DescriptionAliasModalDecision) => void;
    anchor?: HTMLElement | null;
    source?: string | null;
    target?: string;
    count?: number | null;
    /** Resume the grid after focus containment ends. */
    onRestoreFocus: () => void;
    /** Atomic ownership for the page-level content and overlay portals. */
    gridOwner?: DescriptionAliasModalGridOwner;
}

export function DescriptionAliasChangeModal({
    open,
    onClose,
    mode,
    onDecision,
    onRestoreFocus,
    anchor,
    source,
    target,
    count,
    gridOwner
}: DescriptionAliasChangeModalProps) {
    const isChange = mode === "change";
    const anchorRef = useMemo(() => ({ current: anchor ?? null }), [anchor]);
    const summaryId = useId();
    const firstActionRef = useRef<HTMLButtonElement>(null);
    const handledRef = useRef(false);
    const overlayProps = useMemo(
        () =>
            gridOwner == null
                ? undefined
                : {
                      ref: gridOwner.portalRef,
                      "data-owned-by-field": "description",
                      "data-owned-by-row": gridOwner.transactionId
                  },
        [gridOwner]
    );

    useEffect(() => {
        if (open) handledRef.current = false;
    }, [open]);

    const runOnce = useCallback((action: () => void) => {
        if (handledRef.current) return;
        handledRef.current = true;
        action();
    }, []);

    return (
        <Popover
            modal
            open={open}
            onOpenChange={(next) => {
                if (!next) runOnce(onClose);
            }}
        >
            <PopoverAnchor virtualRef={anchorRef} />
            {/* A click away backs out of the choice without activating the cell underneath. */}
            {open &&
                gridOwner &&
                createPortal(
                    <div
                        {...overlayProps}
                        data-slot="dialog-overlay"
                        className="pointer-events-auto fixed inset-0 z-40"
                    />,
                    document.body
                )}
            <PopoverContent
                ref={gridOwner?.portalRef}
                align="start"
                collisionPadding={8}
                aria-label={isChange ? "Change Description" : "Remove Description"}
                aria-describedby={summaryId}
                data-owned-by-row={gridOwner?.transactionId}
                data-owned-by-field={gridOwner == null ? undefined : "description"}
                data-transaction-grid-nested-widget
                className="max-h-(--radix-popover-content-available-height) w-72 max-w-[calc(100vw-1rem)] overflow-auto rounded-lg p-1.5 shadow-lg"
                onOpenAutoFocus={(event) => {
                    event.preventDefault();
                    firstActionRef.current?.focus({ preventScroll: true });
                }}
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    onRestoreFocus();
                }}
                onKeyDown={(event) => {
                    if (event.key === "Enter" && event.repeat) event.preventDefault();
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                    event.preventDefault();
                    event.stopPropagation();
                    const actions = Array.from(event.currentTarget.querySelectorAll("button"));
                    const current = actions.findIndex((action) => action === event.target);
                    actions[current + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
                }}
            >
                <div id={summaryId} className="px-2 py-2 text-sm font-medium break-words">
                    {isChange ? (
                        <>
                            Change “{source}” to “{target}”?
                        </>
                    ) : (
                        <>Remove “{source}” and restore original descriptions?</>
                    )}
                </div>
                <Button
                    ref={firstActionRef}
                    type="button"
                    variant="ghost"
                    className="focus:bg-accent focus:text-accent-foreground w-full justify-start px-2"
                    onClick={() => runOnce(() => onDecision("one"))}
                >
                    {isChange ? "Change just this one" : "Remove from just this one"}
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    className="focus:bg-accent focus:text-accent-foreground w-full justify-start px-2"
                    onClick={() => runOnce(() => onDecision("all"))}
                >
                    {isChange ? "Change all" : "Remove from all"}
                    {count != null && ` ${count} transactions`}
                </Button>
                <div className="mt-1 flex items-center justify-between border-t pt-1 pl-2">
                    <span className="text-muted-foreground text-xs">↑↓ Choose · Enter Apply</span>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => runOnce(onClose)}
                    >
                        Cancel{" "}
                        <kbd aria-hidden="true" className="text-muted-foreground text-xs">
                            Esc
                        </kbd>
                    </Button>
                </div>
            </PopoverContent>
        </Popover>
    );
}
