"use client";

/**
 * DescriptionAliasesTable Component
 *
 * Container component for managing description aliases in the vault.
 * Displays aliases as a flat list with inline editing.
 */

import { Check, Pencil, TextCursorInput, Trash2, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDescriptionAliases, useDescriptionAliasActions } from "@/lib/crdt/context";
import type { DescriptionAliasMutationResult } from "@/lib/crdt/description-aliases";
import type { RealDescriptionAlias } from "@/lib/domain/description-aliases";
import { cn } from "@/lib/utils";

import { Catalog, CatalogExample } from "../Catalog";
import { useDescriptionAliasLookup } from "./useDescriptionAliasLookup";

export interface DescriptionAliasesTableProps {
    className?: string;
}

/**
 * Description aliases table with flat display and inline editing.
 */
export function DescriptionAliasesTable({ className }: DescriptionAliasesTableProps) {
    const [isAdding, setIsAdding] = useState(false);
    const [newAliasName, setNewAliasName] = useState("");
    const [addError, setAddError] = useState<string | null>(null);

    // Get aliases from CRDT state
    const aliases = useDescriptionAliases();
    const aliasLookup = useDescriptionAliasLookup(aliases);

    const { createDescriptionAlias, removeAllDescriptionAliases, renameDescriptionAlias } =
        useDescriptionAliasActions();

    // Get list of active real aliases (not deleted, not symlinks)
    const activeAliases = useMemo(() => {
        return [...aliasLookup.activeRealAliases].sort((a, b) => a.name.localeCompare(b.name));
    }, [aliasLookup]);

    // Handle adding a new alias
    const handleAdd = useCallback(() => {
        if (!newAliasName.trim()) return;

        const id = crypto.randomUUID();
        const result = createDescriptionAlias({ aliasId: id, name: newAliasName });
        if (!result.ok) {
            setAddError(result.error.message);
            return;
        }

        setAddError(null);
        setNewAliasName("");
        setIsAdding(false);
    }, [createDescriptionAlias, newAliasName]);

    // Handle keyboard events for add input
    const handleAddKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === "Enter") {
                e.preventDefault();
                handleAdd();
            } else if (e.key === "Escape") {
                e.preventDefault();
                setIsAdding(false);
                setNewAliasName("");
            }
        },
        [handleAdd]
    );

    // Handle cancel add
    const handleCancelAdd = useCallback(() => {
        setIsAdding(false);
        setNewAliasName("");
        setAddError(null);
    }, []);

    return (
        <Catalog
            className={className}
            title="Tx Descriptions"
            action="Add Alias"
            description="Replace bank descriptions with names you recognise."
            onCreate={isAdding ? undefined : () => setIsAdding(true)}
        >
            {/* Add new alias form */}
            {isAdding && (
                <div className="bg-card flex flex-col gap-3 rounded-lg border p-4">
                    <div className="flex items-center gap-2">
                        <Input
                            value={newAliasName}
                            onChange={(e) => setNewAliasName(e.target.value)}
                            onKeyDown={handleAddKeyDown}
                            placeholder="Enter alias name"
                            className="min-h-[44px] max-w-xs"
                            autoFocus
                        />
                    </div>

                    {addError && (
                        <p role="alert" className="text-destructive text-sm">
                            {addError}
                        </p>
                    )}

                    <div className="flex items-center gap-2">
                        <Button
                            className="min-h-[44px]"
                            size="sm"
                            onClick={handleAdd}
                            disabled={!newAliasName.trim()}
                        >
                            Add Alias
                        </Button>
                        <Button
                            className="min-h-[44px]"
                            size="sm"
                            variant="ghost"
                            onClick={handleCancelAdd}
                        >
                            Cancel
                        </Button>
                    </div>
                </div>
            )}

            {/* Aliases list */}
            <div className="space-y-2">
                {activeAliases.length === 0
                    ? !isAdding && <CatalogExample kind="aliases" />
                    : activeAliases.map((alias) => (
                          <AliasRow
                              key={alias.id}
                              alias={alias}
                              onUpdate={(id, name) => renameDescriptionAlias({ aliasId: id, name })}
                              onDelete={removeAllDescriptionAliases}
                          />
                      ))}
            </div>
        </Catalog>
    );
}

// ============================================
// AliasRow Component
// ============================================

interface AliasRowProps {
    alias: RealDescriptionAlias;
    onUpdate: (id: string, name: string) => DescriptionAliasMutationResult<string>;
    onDelete: (id: string) => DescriptionAliasMutationResult<undefined>;
}

function AliasRow({ alias, onUpdate, onDelete }: AliasRowProps) {
    const [isEditing, setIsEditing] = useState(false);
    const [editedName, setEditedName] = useState(alias.name);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [mutationError, setMutationError] = useState<string | null>(null);

    const handleStartEdit = useCallback(() => {
        setEditedName(alias.name);
        setIsEditing(true);
    }, [alias.name]);

    const handleSave = useCallback(() => {
        const trimmedName = editedName.trim();
        if (!trimmedName) {
            setIsEditing(false);
            return;
        }

        if (trimmedName !== alias.name) {
            const result = onUpdate(alias.id, trimmedName);
            if (!result.ok) {
                setMutationError(result.error.message);
                return;
            }
        }

        setMutationError(null);
        setIsEditing(false);
    }, [alias.id, alias.name, editedName, onUpdate]);

    const handleCancel = useCallback(() => {
        setEditedName(alias.name);
        setIsEditing(false);
        setMutationError(null);
    }, [alias.name]);

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === "Enter") {
                e.preventDefault();
                handleSave();
            } else if (e.key === "Escape") {
                e.preventDefault();
                handleCancel();
            }
        },
        [handleSave, handleCancel]
    );

    const handleDeleteClick = useCallback(() => {
        if (showDeleteConfirm) {
            const result = onDelete(alias.id);
            if (!result.ok) {
                setMutationError(result.error.message);
                return;
            }
            setMutationError(null);
            setShowDeleteConfirm(false);
        } else {
            setShowDeleteConfirm(true);
        }
    }, [alias.id, onDelete, showDeleteConfirm]);

    const handleDeleteCancel = useCallback(() => {
        setShowDeleteConfirm(false);
    }, []);

    const txCount = Object.keys(alias.transactionIds).filter((k) => k !== "$cid").length;

    return (
        <div
            data-testid={`alias-row-${alias.id}`}
            data-alias-name={alias.name}
            className={cn(
                "bg-card flex items-center gap-2 rounded-lg border p-2 transition-colors sm:gap-3 sm:p-4",
                "hover:bg-accent/50"
            )}
        >
            {/* Icon */}
            <div className="bg-muted flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
                <TextCursorInput className="text-muted-foreground h-5 w-5" />
            </div>

            {/* Name and details */}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                {isEditing ? (
                    <div className="flex flex-col gap-3">
                        <Input
                            value={editedName}
                            onChange={(e) => setEditedName(e.target.value)}
                            onKeyDown={handleKeyDown}
                            placeholder="Alias name"
                            className="min-h-[44px] max-w-xs"
                            autoFocus
                        />
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={handleSave}
                                className="min-h-[44px] gap-1"
                            >
                                <Check className="h-4 w-4 text-green-600" />
                                Save
                            </Button>
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={handleCancel}
                                className="min-h-[44px] gap-1"
                            >
                                <X className="text-destructive h-4 w-4" />
                                Cancel
                            </Button>
                        </div>
                    </div>
                ) : (
                    <>
                        <span className="font-medium wrap-anywhere">{alias.name}</span>
                        {txCount > 0 && (
                            <span className="text-muted-foreground text-xs">
                                {txCount} transaction{txCount !== 1 ? "s" : ""}
                            </span>
                        )}
                    </>
                )}
                {mutationError && (
                    <span role="alert" className="text-destructive text-xs">
                        {mutationError}
                    </span>
                )}
            </div>

            {/* Actions */}
            <div className="text-muted-foreground flex items-center empty:hidden">
                {!isEditing && (
                    <>
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={handleStartEdit}
                            className="size-[44px] p-0"
                        >
                            <Pencil className="h-4 w-4" />
                            <span className="sr-only">Edit</span>
                        </Button>

                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={handleDeleteClick}
                            onBlur={handleDeleteCancel}
                            className={cn(
                                "size-[44px] p-0",
                                showDeleteConfirm && "bg-destructive text-destructive-foreground"
                            )}
                        >
                            {showDeleteConfirm ? (
                                <Check className="h-4 w-4" />
                            ) : (
                                <Trash2 className="h-4 w-4" />
                            )}
                            <span className="sr-only">
                                {showDeleteConfirm ? "Confirm delete" : "Delete"}
                            </span>
                        </Button>
                    </>
                )}
            </div>
        </div>
    );
}
