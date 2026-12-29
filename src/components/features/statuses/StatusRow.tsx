"use client";

/**
 * StatusRow Component
 *
 * Individual row in the statuses table with inline editing support.
 * Shows status name, behavior flag, default indicator, and actions.
 */

import { Check, CircleCheck, CircleDot, Pencil, Trash2, X } from "lucide-react";
import { useCallback, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTransientFlag } from "@/components/ui/use-transient-flag";
import type { Status } from "@/lib/crdt/schema";
import { cn } from "@/lib/utils";

import { BehaviorSelector, type StatusBehavior } from "./BehaviorSelector";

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
    const [isEditing, setIsEditing] = useState(false);
    const [editedName, setEditedName] = useState(status.name);
    const [editedBehavior, setEditedBehavior] = useState<StatusBehavior | undefined>(
        status.behavior
    );
    const {
        isActive: showDeleteConfirm,
        hold: armDeleteConfirm,
        reset: clearDeleteConfirm,
        resetSoon: clearDeleteConfirmSoon
    } = useTransientFlag(DELETE_CONFIRM_BLUR_MS);

    // Handle starting edit mode
    const handleStartEdit = useCallback(() => {
        setEditedName(status.name);
        setEditedBehavior(status.behavior);
        setIsEditing(true);
    }, [status.name, status.behavior]);

    // Handle saving inline edits
    const handleSave = useCallback(() => {
        const trimmedName = editedName.trim();
        if (!trimmedName) {
            setIsEditing(false);
            return;
        }

        const updates: Partial<Status> = {};

        if (trimmedName !== status.name) {
            updates.name = trimmedName;
        }

        if (editedBehavior !== status.behavior) {
            updates.behavior = editedBehavior;
        }

        if (Object.keys(updates).length > 0) {
            onUpdate(status.id, updates);
        }

        setIsEditing(false);
    }, [status.id, status.name, status.behavior, editedName, editedBehavior, onUpdate]);

    // Handle canceling inline edits
    const handleCancel = useCallback(() => {
        setEditedName(status.name);
        setEditedBehavior(status.behavior);
        setIsEditing(false);
    }, [status.name, status.behavior]);

    // Handle keyboard shortcuts in edit mode
    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === "Enter") {
                handleSave();
            } else if (e.key === "Escape") {
                handleCancel();
            }
        },
        [handleSave, handleCancel]
    );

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
                "hover:bg-muted/50 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-1 py-3",
                isEditing && "bg-muted/50",
                className
            )}
            data-testid={`status-row-${status.id}`}
        >
            {/* Status Icon */}
            <div className="text-teal-700 dark:text-teal-400">
                {status.isDefault ? (
                    <CircleCheck className="h-4 w-4" />
                ) : (
                    <CircleDot className="h-4 w-4" />
                )}
            </div>

            {/* Status Name */}
            <div className="min-w-0">
                {isEditing ? (
                    <Input
                        value={editedName}
                        onChange={(e) => setEditedName(e.target.value)}
                        onKeyDown={handleKeyDown}
                        autoFocus
                        className="min-h-[44px]"
                        aria-label="Status name"
                        placeholder="Status name"
                        data-testid="status-name-input"
                    />
                ) : (
                    <span className="font-medium wrap-anywhere">{status.name}</span>
                )}
            </div>
            {isEditing ? (
                <BehaviorSelector
                    className="col-start-2 min-h-[44px] w-full"
                    value={editedBehavior}
                    onChange={setEditedBehavior}
                />
            ) : (
                (status.isDefault || status.behavior === "treatAsPaid") && (
                    <div className="col-start-2 flex flex-wrap gap-1">
                        {status.isDefault && <Badge variant="secondary">Default</Badge>}
                        {status.behavior === "treatAsPaid" && (
                            <Badge variant="outline">Treat as Paid</Badge>
                        )}
                    </div>
                )
            )}

            {/* Actions */}
            <div
                className={cn(
                    "text-muted-foreground flex justify-end",
                    isEditing
                        ? "col-start-2 sm:col-start-3 sm:row-span-2 sm:row-start-1"
                        : "col-start-3 row-span-2 row-start-1"
                )}
            >
                {isEditing ? (
                    <>
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={handleSave}
                            className="size-[44px]"
                            title="Save"
                            aria-label="Save status"
                            data-testid="save-status-btn"
                        >
                            <Check className="h-4 w-4" />
                        </Button>
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={handleCancel}
                            className="size-[44px]"
                            title="Cancel"
                            aria-label="Cancel status"
                            data-testid="cancel-status-btn"
                        >
                            <X className="h-4 w-4" />
                        </Button>
                    </>
                ) : (
                    <>
                        {!status.isDefault && (
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => onSetDefault(status.id)}
                                className="size-[44px]"
                                title="Set as default"
                                aria-label="Set as default status"
                                data-testid="set-default-btn"
                            >
                                <CircleCheck className="h-4 w-4" />
                            </Button>
                        )}
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={handleStartEdit}
                            className="size-[44px]"
                            title="Edit"
                            aria-label="Edit status"
                            data-testid="edit-status-btn"
                        >
                            <Pencil className="size-4 text-violet-700 dark:text-violet-400" />
                        </Button>
                        {canDelete && !status.isDefault && (
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={handleDeleteClick}
                                onBlur={clearDeleteConfirmSoon}
                                className={cn(
                                    "size-[44px]",
                                    showDeleteConfirm && "text-destructive hover:text-destructive"
                                )}
                                title={showDeleteConfirm ? "Click again to confirm" : "Delete"}
                                aria-label={
                                    showDeleteConfirm ? "Confirm delete status" : "Delete status"
                                }
                                data-testid="delete-status-btn"
                            >
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
