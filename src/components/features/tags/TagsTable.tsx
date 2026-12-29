"use client";

/**
 * TagsTable Component
 *
 * Container component for managing tags in the vault.
 * Displays tags in hierarchical order with inline editing.
 */

import { useCallback, useMemo, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useNewRowsFirst } from "@/hooks/use-new-rows-first";
import { useVaultAction, useVaultSelector } from "@/lib/crdt/context";
import { getAllTransactions } from "@/lib/crdt/queries";
import type { Tag, TagInput } from "@/lib/crdt/schema";
import { getEntriesOfLoroMap } from "@/lib/crdt/utils";
import { buildHierarchicalTagList, getNextTagColor } from "@/lib/domain";

import { Catalog, CatalogExample } from "../Catalog";
import { insertIntoDraftRecord } from "../draft-record";
import { ParentTagSelector } from "./ParentTagSelector";
import { TagRow } from "./TagRow";

export interface TagsTableProps {
    /** Additional CSS classes */
    className?: string;
}

/**
 * Check if a tag has any children.
 */
function hasChildren(tagId: string, tags: Tag[]): boolean {
    return tags.some((t) => t.parentTagId === tagId);
}

/**
 * Tags table with hierarchical display and inline editing.
 */
export function TagsTable({ className }: TagsTableProps) {
    const { pin, orderRows } = useNewRowsFirst();
    const [isAdding, setIsAdding] = useState(false);
    const [newTagName, setNewTagName] = useState("");
    const [newTagParentId, setNewTagParentId] = useState("");
    const [newTagIsTransfer, setNewTagIsTransfer] = useState(false);

    // Get tags and transactions from CRDT state
    const tags = useVaultSelector((state) => state.tags);
    const transactions = useVaultSelector((state) => state.transactions);

    // Create CRDT mutation action
    const updateVault = useVaultAction(
        (
            draft,
            action: { type: "add" | "update" | "delete"; id: string; data?: Partial<TagInput> }
        ) => {
            switch (action.type) {
                case "add":
                    if (action.data) {
                        insertIntoDraftRecord(draft.tags, action.id, action.data);
                    }
                    break;
                case "update":
                    if (draft.tags[action.id] && action.data) {
                        Object.assign(draft.tags[action.id], action.data);
                    }
                    break;
                case "delete":
                    if (draft.tags[action.id]) {
                        draft.tags[action.id].deletedAt = Temporal.Now.instant();
                    }
                    break;
            }
        },
        []
    );

    // Get list of active tags (not deleted)
    const activeTags = useMemo(() => {
        return getEntriesOfLoroMap(tags)
            .filter(([, tag]) => tag && !tag.deletedAt)
            .map(([id, tag]) => ({ ...tag, id }));
    }, [tags]);

    // Build hierarchical list for display
    const hierarchicalTags = useMemo(
        () => buildHierarchicalTagList(activeTags, orderRows),
        [activeTags, orderRows]
    );

    // Check if a tag has transactions
    const tagHasTransactions = useCallback(
        (tagId: string): boolean => {
            for (const tx of getAllTransactions(transactions)) {
                if (!tx.deletedAt && tx.tagIds?.includes(tagId)) {
                    return true;
                }
            }
            return false;
        },
        [transactions]
    );

    // Check if a tag can be deleted (no transactions and no children)
    const canDeleteTag = useCallback(
        (tagId: string): boolean => {
            return !tagHasTransactions(tagId) && !hasChildren(tagId, activeTags);
        },
        [tagHasTransactions, activeTags]
    );

    // Handle adding a new tag
    const handleAdd = useCallback(() => {
        const trimmedName = newTagName.trim();
        if (!trimmedName) return;

        const id = crypto.randomUUID();
        const usedColors = activeTags.map((t) => t.color);
        const color = getNextTagColor(usedColors);

        updateVault({
            type: "add",
            id,
            data: {
                id,
                name: trimmedName,
                color,
                parentTagId: newTagParentId || undefined,
                isTransfer: newTagIsTransfer
            }
        });

        pin(id);
        setNewTagName("");
        setNewTagParentId("");
        setNewTagIsTransfer(false);
        setIsAdding(false);
    }, [newTagName, newTagParentId, newTagIsTransfer, activeTags, updateVault, pin]);

    // Handle updating a tag
    const handleUpdate = useCallback(
        (id: string, data: Partial<Tag>) => {
            updateVault({ type: "update", id, data });
        },
        [updateVault]
    );

    // Handle deleting a tag
    const handleDelete = useCallback(
        (id: string) => {
            updateVault({ type: "delete", id });
        },
        [updateVault]
    );

    // Handle keyboard events for add input
    const handleAddKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === "Enter") {
                e.preventDefault();
                handleAdd();
            } else if (e.key === "Escape") {
                e.preventDefault();
                setIsAdding(false);
                setNewTagName("");
                setNewTagParentId("");
                setNewTagIsTransfer(false);
            }
        },
        [handleAdd]
    );

    // Handle cancel add
    const handleCancelAdd = useCallback(() => {
        setIsAdding(false);
        setNewTagName("");
        setNewTagParentId("");
        setNewTagIsTransfer(false);
    }, []);

    return (
        <Catalog
            className={className}
            title="Tags"
            action="Add Tag"
            description="Organise transactions by category. Choose a parent tag to group related expenses."
            onCreate={isAdding ? undefined : () => setIsAdding(true)}
        >
            {/* Add new tag form */}
            {isAdding && (
                <div className="bg-card flex flex-col gap-3 rounded-lg border p-2 sm:p-4">
                    <div className="flex items-center gap-2">
                        <Input
                            value={newTagName}
                            onChange={(e) => setNewTagName(e.target.value)}
                            onKeyDown={handleAddKeyDown}
                            placeholder="Enter tag name"
                            className="min-h-[44px] max-w-xs"
                            autoFocus
                        />
                    </div>

                    <div className="flex items-center gap-2">
                        <span className="text-muted-foreground text-sm">Parent:</span>
                        <ParentTagSelector
                            value={newTagParentId}
                            onChange={setNewTagParentId}
                            availableTags={activeTags}
                            className="min-h-[44px] max-w-xs"
                        />
                    </div>

                    <div className="flex items-center gap-2">
                        <Checkbox
                            id="new-tag-transfer"
                            checked={newTagIsTransfer}
                            onCheckedChange={(checked) => setNewTagIsTransfer(checked === true)}
                        />
                        <label
                            htmlFor="new-tag-transfer"
                            className="text-muted-foreground cursor-pointer text-sm"
                        >
                            Transfer tag (exclude from expense reports)
                        </label>
                    </div>

                    <div className="flex items-center gap-2">
                        <Button
                            className="min-h-[44px]"
                            size="sm"
                            onClick={handleAdd}
                            disabled={!newTagName.trim()}
                        >
                            Add Tag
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

            {/* Tags list */}
            <div className="space-y-2">
                {activeTags.length === 0
                    ? !isAdding && <CatalogExample kind="tags" />
                    : hierarchicalTags.map(({ tag, depth, parentName }) => (
                          <TagRow
                              key={tag.id}
                              tag={tag}
                              allTags={activeTags}
                              depth={depth}
                              parentName={parentName}
                              onUpdate={handleUpdate}
                              onDelete={handleDelete}
                              canDelete={canDeleteTag(tag.id)}
                          />
                      ))}
            </div>
        </Catalog>
    );
}
