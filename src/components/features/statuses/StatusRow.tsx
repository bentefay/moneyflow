"use client";

/**
 * StatusRow Component
 *
 * Individual row in the statuses table with inline editing support.
 * Shows status name, behavior flag, default indicator, and actions.
 */

import { CircleCheck, CircleDot, Trash2 } from "lucide-react";
import { useCallback } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InlineTextField } from "@/components/ui/inline-text-field";
import { useTransientFlag } from "@/components/ui/use-transient-flag";
import type { Status } from "@/lib/crdt/schema";
import { cn } from "@/lib/utils";

import { BehaviorSelector } from "./BehaviorSelector";

/** Grace period before a blurred delete button drops back out of confirm mode. */
const DELETE_CONFIRM_BLUR_MS = 200;

export interface StatusRowProps {
    /** Status data */
    status: Status;
    /** Callback when status is updated */
    onUpdate: (id: string, data: Partial<Status>) => void;
    /** Callback when status is deleted */
    onDelete: (id: string) => void;
    /** Callback when status is set as default */
    onSetDefault: (id: string) => void;
    /** Whether this status can be deleted (not if it has transactions or is default) */
    canDelete?: boolean;
    /** Additional CSS classes */
    className?: string;
}

/**
 * Status row component with inline editing.
 */
export function StatusRow({
    status,
    onUpdate,
    onDelete,
    onSetDefault,
    canDelete = true,
    className
}: StatusRowProps) {
    const {
        isActive: showDeleteConfirm,
        hold: armDeleteConfirm,
        reset: clearDeleteConfirm,
        resetSoon: clearDeleteConfirmSoon
    } = useTransientFlag(DELETE_CONFIRM_BLUR_MS);

    // Handle delete confirmation
    const handleDeleteClick = useCallback(() => {
        if (showDeleteConfirm) {
            onDelete(status.id);
            clearDeleteConfirm();
        } else {
            armDeleteConfirm();
        }
    }, [armDeleteConfirm, clearDeleteConfirm, showDeleteConfirm, status.id, onDelete]);

    return (
        <div
            className={cn(
                "hover:bg-muted/50 focus-within:bg-muted/50 grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-1 py-3 pr-3",
                className
            )}
            data-testid={`status-row-${status.id}`}
        >
            {status.isDefault ? (
                <CircleCheck
                    aria-hidden="true"
                    className="size-4 justify-self-center text-teal-700 dark:text-teal-400"
                />
            ) : (
                <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => onSetDefault(status.id)}
                    className="text-muted-foreground size-[44px] hover:text-teal-700 dark:hover:text-teal-400"
                    title="Set as default"
                    aria-label={`Set ${status.name} as default status`}
                    data-testid="set-default-btn"
                >
                    <CircleDot />
                </Button>
            )}
            <div className="flex min-w-0 flex-col items-start sm:flex-row sm:items-center sm:gap-3">
                <div className="w-full min-w-0 sm:flex-1">
                    <InlineTextField
                        label="Status name"
                        value={status.name}
                        display={status.name}
                        onSave={(name) => {
                            if (!name) return "Enter a status name.";
                            onUpdate(status.id, { name });
                        }}
                        className="min-h-[44px] font-medium wrap-anywhere whitespace-normal"
                        inputClassName="min-h-[44px]"
                        inputTestId="status-name-input"
                    />
                </div>
                <div className="flex flex-wrap items-center gap-x-2">
                    {status.isDefault && <Badge variant="secondary">Default</Badge>}
                    <BehaviorSelector
                        inline
                        value={status.behavior}
                        onChange={(behavior) => onUpdate(status.id, { behavior })}
                    />
                </div>
            </div>
            {canDelete && !status.isDefault && (
                <Button
                    variant="ghost"
                    size="icon"
                    onClick={handleDeleteClick}
                    onBlur={clearDeleteConfirmSoon}
                    className={cn(
                        "text-muted-foreground size-[44px]",
                        showDeleteConfirm && "text-destructive hover:text-destructive"
                    )}
                    title={showDeleteConfirm ? "Click again to confirm" : "Delete"}
                    aria-label={showDeleteConfirm ? "Confirm delete status" : "Delete status"}
                    data-testid="delete-status-btn"
                >
                    <Trash2 />
                </Button>
            )}
        </div>
    );
}
