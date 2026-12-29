"use client";

import { Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import type { DuplicateGroup } from "@/lib/crdt/mutations";
import { cn } from "@/lib/utils";

import { PARKED_ACTION_FOCUS_CHROME } from "./cells/cell-chrome";

export type DuplicateAction = "keep" | "delete";
export interface ComparisonRow {
    id: string;
    fields: Record<string, string>;
}
export type ResolveCopies = (action: DuplicateAction, ids: readonly string[]) => void;

function Comparison({ original, copy }: { original: ComparisonRow; copy: ComparisonRow }) {
    const differences = Object.keys(original.fields).filter(
        (field) => copy.fields[field] !== original.fields[field]
    );
    if (!differences.length)
        return (
            <span className="rounded bg-green-100 px-1.5 py-1 font-medium text-green-900 dark:bg-green-950 dark:text-green-100">
                Identical
            </span>
        );
    return (
        <ul className="space-y-1">
            {differences.map((field) => (
                <li key={field}>
                    <strong>{field}</strong>{" "}
                    <span className="text-muted-foreground">
                        {original.fields[field] || "Blank"}
                    </span>
                    {" → "}
                    <span className="rounded bg-red-100 px-1 font-medium text-red-900 dark:bg-red-950 dark:text-red-100">
                        {copy.fields[field] || "Blank"}
                    </span>
                </li>
            ))}
        </ul>
    );
}

function GroupActions({
    count,
    resolve
}: {
    count: number;
    resolve: (action: DuplicateAction) => void;
}) {
    const [confirm, setConfirm] = useState(false);
    return confirm ? (
        <div className="flex flex-wrap items-center gap-2">
            <span>
                Delete {count} {count === 1 ? "copy" : "copies"}? Originals stay.
            </span>
            <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>
                Cancel
            </Button>
            <Button size="sm" variant="destructive" onClick={() => resolve("delete")}>
                Confirm deletion
            </Button>
        </div>
    ) : (
        <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => resolve("keep")}>
                Keep all duplicates
            </Button>
            <Button size="sm" variant="destructive" onClick={() => setConfirm(true)}>
                Delete all duplicates
            </Button>
        </div>
    );
}

export function BulkDuplicateActions({
    collect,
    resolve
}: {
    collect: () => DuplicateGroup[];
    resolve: (groups: DuplicateGroup[], action: DuplicateAction) => void;
}) {
    const [groups, setGroups] = useState<DuplicateGroup[] | null>(null);
    const count = groups?.reduce((total, group) => total + group.duplicateIds.length, 0) ?? 0;
    return (
        <Popover open={groups != null} onOpenChange={(open) => setGroups(open ? collect() : null)}>
            <PopoverTrigger asChild>
                <Button size="sm" variant="ghost">
                    <Copy />
                    Duplicates
                </Button>
            </PopoverTrigger>
            <PopoverContent
                className="w-96 max-w-[95vw] space-y-3 text-sm"
                aria-label="Selected duplicates"
            >
                {groups && count > 0 ? (
                    <>
                        <p>
                            {count} suspected {count === 1 ? "duplicate" : "duplicates"} under{" "}
                            {groups.length} selected {groups.length === 1 ? "row" : "rows"}. Keeping
                            copies adds separate transactions to your balance.
                        </p>
                        <GroupActions
                            count={count}
                            resolve={(action) => {
                                resolve(groups, action);
                                setGroups(null);
                            }}
                        />
                    </>
                ) : (
                    <p>No duplicates under the selected rows.</p>
                )}
            </PopoverContent>
        </Popover>
    );
}

export function DuplicateBadge({
    original,
    copies,
    onResolve
}: {
    original: ComparisonRow;
    copies: ComparisonRow[];
    onResolve?: ResolveCopies;
}) {
    const [mode, setMode] = useState<"closed" | "hover" | "pinned">("closed");
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const panel = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    useEffect(() => () => clearTimeout(timer.current), []);
    const leave = () => {
        clearTimeout(timer.current);
        timer.current = setTimeout(
            () => setMode((current) => (current === "hover" ? "closed" : current)),
            300
        );
    };
    const fields = Object.keys(original.fields);
    const identical = copies.every((copy) =>
        fields.every((key) => copy.fields[key] === original.fields[key])
    );
    const count = copies.length;
    const label = count + " suspected " + (count === 1 ? "duplicate" : "duplicates");
    function resolve(action: DuplicateAction, ids: readonly string[]) {
        onResolve?.(action, ids);
        if (ids.length === count) setMode("closed");
    }
    return (
        <Popover
            open={mode !== "closed"}
            onOpenChange={(open) => setMode(open ? "pinned" : "closed")}
        >
            <PopoverAnchor asChild>
                <button
                    type="button"
                    ref={trigger}
                    onKeyDown={(event) => {
                        if (mode === "pinned" && event.key === "Tab" && !event.shiftKey) {
                            event.preventDefault();
                            event.stopPropagation();
                            panel.current?.querySelector("button")?.focus();
                        }
                    }}
                    title="Potential duplicate"
                    aria-label={label}
                    aria-haspopup="dialog"
                    aria-expanded={mode !== "closed"}
                    className={cn(
                        "inline-flex items-center gap-0.5 rounded bg-amber-100 px-1 py-0.5 text-xs font-medium text-amber-900 tabular-nums dark:bg-amber-900 dark:text-amber-100",
                        PARKED_ACTION_FOCUS_CHROME
                    )}
                    onPointerEnter={(event) => {
                        if (event.pointerType === "mouse") {
                            clearTimeout(timer.current);
                            setMode((current) => (current === "closed" ? "hover" : current));
                        }
                    }}
                    onPointerLeave={leave}
                    onClick={() =>
                        setMode((current) => (current === "pinned" ? "closed" : "pinned"))
                    }
                >
                    <Copy className="size-3.5" />
                    {count}
                </button>
            </PopoverAnchor>
            {mode !== "closed" && (
                <PopoverContent
                    align="end"
                    collisionPadding={12}
                    aria-label="Review duplicates"
                    className="max-h-[min(75vh,var(--radix-popover-content-available-height))] w-fit max-w-[94vw] space-y-3 overflow-auto text-sm"
                    ref={panel}
                    onOpenAutoFocus={(event) => event.preventDefault()}
                    onCloseAutoFocus={(event) => event.preventDefault()}
                    onEscapeKeyDown={() => trigger.current?.focus()}
                    onInteractOutside={(event) => {
                        if (event.target instanceof Node && trigger.current?.contains(event.target))
                            event.preventDefault();
                    }}
                    onPointerEnter={() => clearTimeout(timer.current)}
                    onPointerLeave={leave}
                    onPointerDown={() => setMode("pinned")}
                    onClick={(event) => event.stopPropagation()}
                >
                    <div>
                        <h3 className="font-semibold">{label}</h3>
                        <p className="text-muted-foreground">
                            Only the original counts toward your balance. Keep a copy to count it
                            separately.
                        </p>
                    </div>
                    {identical && <p className="font-medium">All rows are the same</p>}
                    <div className="overflow-x-auto rounded border">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-muted">
                                <tr>
                                    <th className="p-2">Row</th>
                                    <th className="p-2">Comparison</th>
                                    <th className="p-2">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {[original, ...copies].map((row, index) => (
                                    <tr key={row.id} className="border-t">
                                        <th className="p-2 whitespace-nowrap">
                                            {index === 0 ? "Original" : "Copy " + index}
                                        </th>
                                        <td className="max-w-80 p-2 wrap-anywhere">
                                            {index === 0 ? (
                                                [
                                                    original.fields.Date,
                                                    original.fields.Description,
                                                    original.fields.Amount
                                                ]
                                                    .filter(Boolean)
                                                    .join(" · ")
                                            ) : (
                                                <Comparison original={original} copy={row} />
                                            )}
                                        </td>
                                        <td className="p-1">
                                            {index > 0 && (
                                                <div className="flex gap-1">
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        aria-label={"Keep copy " + index}
                                                        onClick={() => resolve("keep", [row.id])}
                                                    >
                                                        Keep copy
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        className="text-destructive"
                                                        aria-label={"Delete copy " + index}
                                                        onClick={() => resolve("delete", [row.id])}
                                                    >
                                                        Delete copy
                                                    </Button>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {count > 1 && (
                        <GroupActions
                            key={count}
                            count={count}
                            resolve={(action) =>
                                resolve(
                                    action,
                                    copies.map((copy) => copy.id)
                                )
                            }
                        />
                    )}
                </PopoverContent>
            )}
        </Popover>
    );
}
