"use client";

import { Plus, Undo2, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DEFAULT_TAG_COLOR, getContrastingTextColor } from "@/lib/domain";
import { cn } from "@/lib/utils";

import { type BulkTagEdit, tagCounts } from "./bulk-tag-edit";
import { normalizeTagName, type TagOption } from "./cells/InlineEditableTags";

export interface BulkTagActions {
    readonly tags: readonly TagOption[];
    readonly collect: () => readonly { readonly tagIds: readonly string[] }[];
    readonly create: (name: string, drafts: readonly TagOption[]) => TagOption;
    readonly apply: (edit: BulkTagEdit) => void;
}

type Choice = "all" | "none";

export function BulkTagPanel({
    id,
    actions,
    close
}: {
    id: string;
    actions: BulkTagActions;
    close: () => void;
}) {
    const { collect, tags, create, apply } = actions;
    // Only enumerate the selection while this editor is mounted.
    const { counts, total } = useMemo(() => {
        const rows = collect();
        return { counts: tagCounts(rows), total: rows.length };
    }, [collect]);
    const [query, setQuery] = useState("");
    const input = useRef<HTMLInputElement>(null);
    const [drafts, setDrafts] = useState<readonly TagOption[]>([]);
    const [choices, setChoices] = useState<ReadonlyMap<string, Choice>>(new Map());
    const available = [...tags, ...drafts];
    const search = normalizeTagName(query);
    const exact = available.find((tag) => normalizeTagName(tag.name) === search);
    const filtered = available.filter((tag) => normalizeTagName(tag.name).includes(search));
    const assigned = (tag: TagOption) => counts.has(tag.id) || choices.has(tag.id);
    const ordered = [...filtered.filter(assigned), ...filtered.filter((tag) => !assigned(tag))];
    const choose = (key: string, choice: Choice | undefined) => {
        setChoices((current) => {
            const next = new Map(current);
            if (choice === undefined) next.delete(key);
            else next.set(key, choice);
            return next;
        });
    };
    const add = (tag: TagOption) => {
        choose(tag.id, counts.get(tag.id) === total ? undefined : "all");
        setQuery("");
        input.current?.focus();
    };
    const addQuery = () => {
        if (!search) return;
        if (exact) return add(exact);
        const tag = create(query.trim(), drafts);
        setDrafts((current) => [...current, tag]);
        add(tag);
    };
    // Ignore tags removed by another vault member while the picker is open.
    const additions = available
        .filter((tag) => choices.get(tag.id) === "all" && counts.get(tag.id) !== total)
        .map((tag) => tag.id);
    const removals = new Set(
        available
            .filter((tag) => choices.get(tag.id) === "none" && counts.has(tag.id))
            .map((tag) => tag.id)
    );
    const changed = additions.length > 0 || removals.size > 0;

    return (
        <div
            role="group"
            aria-label="Edit tags"
            className="bg-popover absolute bottom-full left-0 mb-2 flex max-h-[min(65dvh,30rem)] w-96 max-w-full flex-col overflow-y-auto rounded-xl border text-sm shadow-lg"
            id={id}
        >
            <div className="flex items-center justify-between gap-2 px-3 pt-2">
                <h3 className="font-semibold">Edit tags</h3>
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!counts.size && !changed}
                    onClick={() => {
                        setChoices(new Map([...counts.keys()].map((key) => [key, "none"])));
                        setQuery("");
                    }}
                >
                    Clear all tags
                </Button>
            </div>
            <div className="px-3 py-2">
                <Input
                    ref={input}
                    autoFocus
                    aria-label="Search tags"
                    placeholder="Search tags..."
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            event.stopPropagation();
                            addQuery();
                        }
                    }}
                />
            </div>
            <div className="min-h-20 overflow-y-auto border-y p-1 max-sm:[&_button]:min-h-11">
                {search && !exact && (
                    <Button
                        data-testid="create-tag-button"
                        variant="ghost"
                        type="button"
                        className="h-auto w-full justify-start wrap-anywhere whitespace-normal"
                        onClick={addQuery}
                    >
                        <Plus />
                        Create “{query.trim()}”
                    </Button>
                )}
                {!ordered.length && !search && (
                    <p className="text-muted-foreground px-3 py-4 text-center">
                        Type a name to create your first tag.
                    </p>
                )}
                {ordered.map((tag) => {
                    const current = counts.get(tag.id) ?? 0;
                    const choice = choices.get(tag.id);
                    const count = choice === "all" ? total : choice === "none" ? 0 : current;
                    const color = tag.color ?? DEFAULT_TAG_COLOR;
                    return (
                        <div
                            key={tag.id}
                            className={cn(
                                "flex min-h-11 items-center gap-1 rounded-lg px-2",
                                choice && "bg-violet-500/10"
                            )}
                        >
                            <span
                                className={cn(
                                    "min-w-0 truncate rounded-full px-2 py-0.5 text-xs font-medium",
                                    choice === "none" && "line-through"
                                )}
                                style={{
                                    backgroundColor: color,
                                    color: getContrastingTextColor(color)
                                }}
                                title={tag.name}
                            >
                                {tag.name}
                            </span>
                            <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">
                                {count} of {total}
                            </span>
                            {choice && current > 0 && (
                                <Button
                                    type="button"
                                    size="icon-sm"
                                    variant="ghost"
                                    title="Restore original selection"
                                    aria-label={`Reset ${tag.name}`}
                                    onClick={() => choose(tag.id, undefined)}
                                >
                                    <Undo2 />
                                </Button>
                            )}
                            {count < total && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Add ${tag.name} to all`}
                                    onClick={() => add(tag)}
                                >
                                    Add to all
                                </Button>
                            )}
                            {count > 0 && (
                                <Button
                                    type="button"
                                    size="icon-sm"
                                    variant="ghost"
                                    title="Remove from all"
                                    aria-label={`Remove ${tag.name} from all`}
                                    onClick={() => choose(tag.id, current ? "none" : undefined)}
                                >
                                    <X />
                                </Button>
                            )}
                        </div>
                    );
                })}
            </div>
            <div className="flex items-center justify-end gap-2 p-3">
                <Button type="button" variant="ghost" size="sm" onClick={close}>
                    Cancel
                </Button>
                <Button
                    type="button"
                    variant="brand"
                    size="sm"
                    disabled={!changed || !total}
                    onClick={() => {
                        apply({
                            add: additions,
                            remove: removals,
                            createdTags: drafts.filter((tag) => additions.includes(tag.id))
                        });
                        close();
                    }}
                >
                    Apply
                </Button>
            </div>
        </div>
    );
}
