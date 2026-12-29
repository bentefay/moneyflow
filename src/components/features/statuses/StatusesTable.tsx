"use client";

/**
 * StatusesTable Component
 *
 * Displays all transaction statuses with inline editing and management.
 * Allows creating new statuses, setting defaults, and configuring behaviors.
 */

import { useCallback, useMemo, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNewRowsFirst } from "@/hooks/use-new-rows-first";
import { useVaultAction, useVaultSelector } from "@/lib/crdt/context";
import { getAllTransactions } from "@/lib/crdt/queries";
import type { Status, StatusInput } from "@/lib/crdt/schema";
import { getEntriesOfLoroMap } from "@/lib/crdt/utils";

import { Catalog } from "../Catalog";
import { insertIntoDraftRecord } from "../draft-record";
import { BehaviorSelector, type StatusBehavior } from "./BehaviorSelector";
import { StatusRow } from "./StatusRow";

export interface StatusesTableProps {
    /** Additional CSS classes */
    className?: string;
}

/**
 * Statuses table component with creation and management.
 */
export function StatusesTable({ className }: StatusesTableProps) {
    const { pin, orderRows } = useNewRowsFirst();
    const [isCreating, setIsCreating] = useState(false);
    const [newName, setNewName] = useState("");
    const [newBehavior, setNewBehavior] = useState<StatusBehavior | undefined>(undefined);

    // Get statuses and transactions from CRDT state
    const statuses = useVaultSelector((state) => state.statuses);
    const transactions = useVaultSelector((state) => state.transactions);

    // Create CRDT mutation action
    const updateVault = useVaultAction(
        (
            draft,
            action: {
                type: "add" | "update" | "delete" | "setDefault";
                id: string;
                data?: Partial<StatusInput>;
            }
        ) => {
            switch (action.type) {
                case "add":
                    if (action.data) {
                        insertIntoDraftRecord(draft.statuses, action.id, action.data);
                    }
                    break;
                case "update":
                    if (draft.statuses[action.id] && action.data) {
                        Object.assign(draft.statuses[action.id], action.data);
                    }
                    break;
                case "delete":
                    if (draft.statuses[action.id]) {
                        draft.statuses[action.id].deletedAt = Temporal.Now.instant();
                    }
                    break;
                case "setDefault":
                    // Clear isDefault from all other statuses
                    for (const [key, status] of getEntriesOfLoroMap(
                        draft.statuses as Record<string, Status>
                    )) {
                        if (status && key !== action.id && status.isDefault) {
                            status.isDefault = false;
                        }
                    }
                    // Set the new default
                    if (draft.statuses[action.id]) {
                        draft.statuses[action.id].isDefault = true;
                    }
                    break;
            }
        },
        []
    );

    // Get list of active statuses (not deleted)
    const activeStatuses = useMemo(() => {
        return getEntriesOfLoroMap(statuses)
            .filter(([, status]) => status && !status.deletedAt)
            .map(([id, status]) => ({ ...status, id }));
    }, [statuses]);

    // Sort statuses: default first, then alphabetically
    const sortedStatuses = useMemo(() => {
        const sorted = [...activeStatuses].sort((a, b) => {
            // Default status first
            if (a.isDefault && !b.isDefault) return -1;
            if (!a.isDefault && b.isDefault) return 1;
            // Then alphabetically
            return a.name.localeCompare(b.name);
        });
        return orderRows(sorted);
    }, [activeStatuses, orderRows]);

    // Compute which statuses have transactions
    const statusesWithTransactions = useMemo(() => {
        const statusIds = new Set<string>();
        for (const tx of getAllTransactions(transactions)) {
            if (!tx.deletedAt && tx.statusId) {
                statusIds.add(tx.statusId);
            }
        }
        return statusIds;
    }, [transactions]);

    // Handle creating a new status
    const handleCreate = useCallback(() => {
        const trimmedName = newName.trim();
        if (!trimmedName) return;

        const id = crypto.randomUUID();
        // Use record with explicit properties - loro-mirror will handle defaults
        const statusData: Record<string, unknown> = {
            id,
            name: trimmedName,
            isDefault: false
        };

        if (newBehavior !== undefined) {
            statusData.behavior = newBehavior;
        }

        updateVault({ type: "add", id, data: statusData as Partial<StatusInput> });

        pin(id);
        setNewName("");
        setNewBehavior(undefined);
        setIsCreating(false);
    }, [newName, newBehavior, updateVault, pin]);

    // Handle canceling creation
    const handleCancelCreate = useCallback(() => {
        setNewName("");
        setNewBehavior(undefined);
        setIsCreating(false);
    }, []);

    // Handle keyboard shortcuts in creation mode
    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === "Enter") {
                handleCreate();
            } else if (e.key === "Escape") {
                handleCancelCreate();
            }
        },
        [handleCreate, handleCancelCreate]
    );

    // Handle updating a status
    const handleUpdate = useCallback(
        (id: string, data: Partial<Status>) => {
            updateVault({ type: "update", id, data });
        },
        [updateVault]
    );

    // Handle deleting a status
    const handleDelete = useCallback(
        (id: string) => {
            updateVault({ type: "delete", id });
        },
        [updateVault]
    );

    // Handle setting a status as default
    const handleSetDefault = useCallback(
        (id: string) => {
            updateVault({ type: "setDefault", id });
        },
        [updateVault]
    );

    // Check if a status can be deleted
    const canDeleteStatus = useCallback(
        (status: Status) => {
            // Cannot delete default status
            if (status.isDefault) return false;
            // Cannot delete if has transactions
            if (statusesWithTransactions.has(status.id)) return false;
            return true;
        },
        [statusesWithTransactions]
    );

    return (
        <Catalog
            className={className}
            title="Statuses"
            description="Use statuses to track your transactions. Only statuses marked Treat as Paid count towards settlement."
            action="Add Status"
            onCreate={isCreating ? undefined : () => setIsCreating(true)}
            actionTestId="add-status-btn"
        >
            {/* Create new status form */}
            {isCreating && (
                <div
                    role="group"
                    aria-label="New status"
                    className="bg-card grid items-center gap-3 rounded-xl border p-3 sm:grid-cols-[1fr_auto_auto]"
                >
                    <div className="flex-1">
                        <Input
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            onKeyDown={handleKeyDown}
                            autoFocus
                            aria-label="Status name"
                            placeholder="Status name"
                            className="min-h-[44px] w-full"
                            data-testid="new-status-name-input"
                        />
                    </div>
                    <div className="sm:w-40">
                        <BehaviorSelector
                            value={newBehavior}
                            onChange={setNewBehavior}
                            className="min-h-[44px] w-full"
                        />
                    </div>
                    <div className="flex items-center gap-1">
                        <Button
                            variant="default"
                            className="min-h-[44px]"
                            size="sm"
                            onClick={handleCreate}
                            disabled={!newName.trim()}
                            data-testid="create-status-btn"
                        >
                            Create
                        </Button>
                        <Button
                            variant="ghost"
                            className="min-h-[44px]"
                            size="sm"
                            onClick={handleCancelCreate}
                            data-testid="cancel-create-status-btn"
                        >
                            Cancel
                        </Button>
                    </div>
                </div>
            )}
            {/* Status list */}
            <div className="bg-card divide-y overflow-hidden rounded-xl border">
                {sortedStatuses.map((status) => (
                    <StatusRow
                        key={status.id}
                        status={status}
                        onUpdate={handleUpdate}
                        onDelete={handleDelete}
                        onSetDefault={handleSetDefault}
                        canDelete={canDeleteStatus(status)}
                    />
                ))}

                {sortedStatuses.length === 0 && !isCreating && (
                    <div className="text-muted-foreground px-2 py-8 text-center">
                        <p>No statuses yet.</p>
                        <p className="mt-1 text-sm">
                            Create a status to categorize your transactions.
                        </p>
                    </div>
                )}
            </div>
        </Catalog>
    );
}
