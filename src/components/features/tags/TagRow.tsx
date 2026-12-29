"use client";

/**
 * TagRow Component
 *
 * Individual row in the tags table with inline editing support.
 * Shows tag name, parent hierarchy, transfer flag, color, and actions.
 */

import { Check, Tag as TagIcon, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InlineTextField } from "@/components/ui/inline-text-field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Tag } from "@/lib/crdt/schema";
import { DEFAULT_TAG_COLOR, getContrastingTextColor, TAG_COLOR_PALETTE } from "@/lib/domain";
import { cn } from "@/lib/utils";

import { ParentTagSelector } from "./ParentTagSelector";

export interface TagRowProps {
    /** Tag data */
    tag: Tag;
    /** All tags for parent selection */
    allTags: Tag[];
    /** Computed hierarchy depth (for indentation) */
    depth: number;
    /** Parent tag name (if any) */
    parentName?: string;
    /** Callback when tag is updated */
    onUpdate: (id: string, data: Partial<Tag>) => void;
    /** Callback when tag is deleted */
    onDelete: (id: string) => void;
    /** Whether this tag can be deleted (not if it has transactions or children) */
    canDelete?: boolean;
    /** Additional CSS classes */
    className?: string;
}

/**
 * Tag row component with inline editing.
 */
export function TagRow({
    tag,
    allTags,
    depth,
    parentName,
    onUpdate,
    onDelete,
    canDelete = true,
    className
}: TagRowProps) {
    const [choosingColor, setChoosingColor] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const displayColor = tag.color ?? DEFAULT_TAG_COLOR;

    // Handle delete confirmation
    const handleDeleteClick = useCallback(() => {
        if (showDeleteConfirm) {
            onDelete(tag.id);
            setShowDeleteConfirm(false);
        } else {
            setShowDeleteConfirm(true);
        }
    }, [tag.id, onDelete, showDeleteConfirm]);

    // Cancel delete confirmation
    const handleDeleteCancel = useCallback(() => {
        setShowDeleteConfirm(false);
    }, []);

    return (
        <div
            data-testid={`tag-row-${tag.id}`}
            data-tag-name={tag.name}
            className={cn(
                "bg-card hover:bg-muted/50 focus-within:bg-muted/50 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 rounded-lg border p-2 sm:flex sm:gap-3 sm:p-4",
                className
            )}
            style={{ marginLeft: `min(${depth * 24}px, 12%)` }}
        >
            <Popover open={choosingColor} onOpenChange={setChoosingColor}>
                <PopoverTrigger asChild>
                    <button
                        type="button"
                        className="focus-visible:ring-ring dark:hover:ring-ring dark:ring-offset-background flex size-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full hover:ring-2 hover:ring-offset-2 focus-visible:ring-2"
                        style={{
                            backgroundColor: displayColor,
                            color: getContrastingTextColor(displayColor)
                        }}
                        aria-label={`Change color for ${tag.name}`}
                        title="Change tag color"
                    >
                        <TagIcon className="size-5" aria-hidden="true" />
                    </button>
                </PopoverTrigger>
                <PopoverContent
                    className="max-h-[var(--radix-popover-content-available-height)] w-auto overflow-y-auto p-3"
                    align="start"
                    aria-label="Tag color"
                >
                    <div className="grid grid-cols-4 gap-2">
                        {TAG_COLOR_PALETTE.map((color) => (
                            <button
                                key={color}
                                type="button"
                                onClick={() => {
                                    if (color !== displayColor) onUpdate(tag.id, { color });
                                    setChoosingColor(false);
                                }}
                                className="flex size-[44px] cursor-pointer items-center justify-center rounded-md transition-transform hover:scale-110"
                                style={{
                                    backgroundColor: color,
                                    color: getContrastingTextColor(color)
                                }}
                                aria-label={`Select color ${color}`}
                                aria-pressed={displayColor === color}
                            >
                                {displayColor === color && (
                                    <Check aria-hidden="true" className="size-5" />
                                )}
                            </button>
                        ))}
                    </div>
                </PopoverContent>
            </Popover>
            <div className="min-w-0 sm:flex-1">
                <InlineTextField
                    label="Tag name"
                    value={tag.name}
                    display={tag.name}
                    onSave={(name) => {
                        if (!name) return "Enter a tag name.";
                        onUpdate(tag.id, { name });
                    }}
                    className="min-h-[44px] font-medium wrap-anywhere whitespace-normal"
                    inputClassName="min-h-[44px]"
                />
            </div>
            <div className="col-span-full row-start-2 flex min-w-0 items-center justify-between gap-2 sm:max-w-[55%] sm:gap-3">
                <ParentTagSelector
                    value={tag.parentTagId ?? ""}
                    onChange={(id) => onUpdate(tag.id, { parentTagId: id || undefined })}
                    availableTags={allTags}
                    currentTagId={tag.id}
                    parentName={parentName}
                    className="text-muted-foreground hover:bg-accent dark:hover:bg-accent max-w-full border-transparent px-1 text-xs shadow-none dark:bg-transparent"
                />
                <label
                    className="text-muted-foreground hover:bg-accent flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 rounded-md px-1 text-xs"
                    title="Exclude from expense reports"
                >
                    <Checkbox
                        checked={tag.isTransfer ?? false}
                        onCheckedChange={(checked) =>
                            onUpdate(tag.id, { isTransfer: checked === true })
                        }
                    />
                    Transfer
                </label>
            </div>
            {canDelete && (
                <Button
                    variant="ghost"
                    size="icon"
                    onClick={handleDeleteClick}
                    onBlur={handleDeleteCancel}
                    aria-label={showDeleteConfirm ? "Confirm delete" : "Delete"}
                    className={cn(
                        "text-muted-foreground size-[44px]",
                        showDeleteConfirm && "bg-destructive text-destructive-foreground"
                    )}
                >
                    {showDeleteConfirm ? <Check /> : <Trash2 />}
                </Button>
            )}
        </div>
    );
}
