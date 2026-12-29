"use client";

/**
 * ParentTagSelector Component
 *
 * Dropdown for selecting a parent tag with hierarchy display.
 * Shows indented tag names to represent the hierarchy.
 */

import { useMemo, useState } from "react";

import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from "@/components/ui/select";
import type { Tag } from "@/lib/crdt/schema";
import { buildHierarchicalTagList, getTagDescendants } from "@/lib/domain";
import { cn } from "@/lib/utils";

export interface ParentTagSelectorProps {
    /** Currently selected parent tag ID */
    value: string;
    /** Callback when selection changes */
    onChange: (value: string) => void;
    /** All active tags, including the current row when editing */
    availableTags: Tag[];
    /** Existing tag whose subtree cannot be selected as a parent. */
    currentTagId?: string;
    /** Parent name from the hierarchy while editing an existing row. */
    parentName?: string;
    /** Additional CSS classes */
    className?: string;
}

// Sentinel value for "no parent" since SelectItem doesn't allow empty string
const NO_PARENT = "__none__";

/**
 * Parent tag selector with hierarchy display.
 */
export function ParentTagSelector({
    value,
    onChange,
    availableTags,
    currentTagId,
    parentName,
    className
}: ParentTagSelectorProps) {
    const [open, setOpen] = useState(false);
    // Only build options for the open menu, not for every visible tag.
    const hierarchicalTags = useMemo(() => {
        if (!open) return [];
        if (!currentTagId) return buildHierarchicalTagList(availableTags);
        const excluded = new Set(
            getTagDescendants(currentTagId, availableTags).map((tag) => tag.id)
        );
        excluded.add(currentTagId);
        return buildHierarchicalTagList(availableTags.filter((tag) => !excluded.has(tag.id)));
    }, [open, availableTags, currentTagId]);
    const display = currentTagId
        ? parentName
            ? `Parent: ${parentName}`
            : "No parent"
        : (availableTags.find((tag) => tag.id === value)?.name ?? "None (top level)");

    // Convert between external value (empty string) and internal value (sentinel)
    const internalValue = value === "" ? NO_PARENT : value;
    const handleChange = (newValue: string) => {
        onChange(newValue === NO_PARENT ? "" : newValue);
    };

    return (
        <Select
            open={open}
            onOpenChange={setOpen}
            value={internalValue}
            onValueChange={handleChange}
        >
            <SelectTrigger
                aria-label={currentTagId ? `Parent tag: ${parentName ?? "None"}` : "Parent tag"}
                className={cn("min-h-[44px] min-w-0", className)}
            >
                <SelectValue placeholder="None (top level)">
                    <span className="truncate">{display}</span>
                </SelectValue>
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={NO_PARENT}>None (top level)</SelectItem>
                {hierarchicalTags.map(({ tag, depth }) => (
                    <SelectItem key={tag.id} value={tag.id}>
                        <span style={{ paddingLeft: depth * 12 }}>{tag.name}</span>
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}
