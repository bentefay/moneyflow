"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActivePeople } from "@/lib/crdt/context";
import { resolvePersonDisplayName } from "@/lib/crdt/person";
import type { Person } from "@/lib/crdt/schema";
import {
    addOwner,
    createEqualOwnerships,
    normalizeOwnerships,
    removeOwner,
    sumOwnerships,
    validateOwnerships
} from "@/lib/domain/ownership";
import { cn } from "@/lib/utils";

export interface OwnershipEditorProps {
    /** Current percentages keyed by person ID. */
    ownerships: Record<string, number>;
    /** Persists the complete allocation. */
    onChange: (ownerships: Record<string, number>) => void;
    /** Disable all editing controls. */
    disabled?: boolean;
    /** Additional CSS classes. */
    className?: string;
}

const ownerColors = ["bg-violet-500", "bg-teal-500", "bg-amber-500", "bg-sky-500", "bg-rose-500"];

export function ownerColor(index: number) {
    return ownerColors[index % ownerColors.length];
}

/** Keep owner order stable while redistributing the remainder, including all-zero shares. */
function changeShare(shares: Record<string, number>, personId: string, percentage: number) {
    const { [personId]: current, ...others } = shares;
    if (current === percentage) return shares;
    return { ...shares, ...addOwner(others, personId, percentage) };
}

export function OwnershipEditor({
    ownerships,
    onChange,
    disabled = false,
    className
}: OwnershipEditorProps) {
    const allPeople = useActivePeople();
    const [isAddingOwner, setIsAddingOwner] = useState(false);
    const [draft, setDraft] = useState<{
        personId: string;
        value: string;
        invalid: boolean;
    } | null>(null);
    const entries = Object.entries(ownerships).filter(([id]) => id !== "$cid");
    const shares = Object.fromEntries(entries);
    const validation = validateOwnerships(shares);
    const single = entries.length === 1;
    const availablePeople = Object.values(allPeople).filter(
        (person): person is Person => typeof person === "object" && !(person.id in shares)
    );

    function remove(personId: string) {
        const remaining = removeOwner(shares, personId);
        onChange(
            sumOwnerships(remaining) === 0
                ? createEqualOwnerships(Object.keys(remaining))
                : remaining
        );
    }

    return (
        <div className={cn("flex flex-col gap-3", className)}>
            {entries.length > 0 && (
                <div aria-hidden="true" className="bg-muted flex h-2 overflow-hidden rounded-full">
                    {entries.map(([personId, percentage], index) => (
                        <span
                            key={personId}
                            className={ownerColor(index)}
                            style={{ width: percentage + "%" }}
                        />
                    ))}
                </div>
            )}
            <div className="space-y-1">
                {entries.map(([personId, percentage], index) => {
                    const person = allPeople[personId];
                    const name =
                        typeof person === "object"
                            ? resolvePersonDisplayName(person)
                            : "Deleted person";
                    return (
                        <div key={personId} className="flex items-center gap-1">
                            <span
                                aria-hidden="true"
                                className={cn(
                                    "mr-1 size-2.5 shrink-0 rounded-full",
                                    ownerColor(index)
                                )}
                            />
                            <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">
                                {name}
                            </span>
                            <div className="relative w-24 shrink-0">
                                <Input
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    max="100"
                                    step="0.01"
                                    value={
                                        draft?.personId === personId
                                            ? draft.value
                                            : percentage.toFixed(2)
                                    }
                                    onChange={(event) => {
                                        const { value, valueAsNumber, validity } =
                                            event.currentTarget;
                                        setDraft({ personId, value, invalid: !validity.valid });
                                        if (validity.valid && Number.isFinite(valueAsNumber)) {
                                            onChange(changeShare(shares, personId, valueAsNumber));
                                        }
                                    }}
                                    onBlur={() => setDraft(null)}
                                    onFocus={(event) => event.currentTarget.select()}
                                    onKeyDown={(event) => {
                                        if (event.key === "Enter") event.currentTarget.blur();
                                    }}
                                    disabled={disabled}
                                    aria-invalid={draft?.personId === personId && draft.invalid}
                                    readOnly={single}
                                    className="h-[44px] [appearance:textfield] px-2 pr-7 text-right tabular-nums read-only:border-transparent read-only:shadow-none dark:read-only:bg-transparent [&::-webkit-inner-spin-button]:appearance-none"
                                    aria-label={`Ownership percentage for ${name}`}
                                />
                                <span
                                    aria-hidden="true"
                                    className="text-muted-foreground pointer-events-none absolute inset-y-0 right-2 flex items-center text-sm"
                                >
                                    %
                                </span>
                            </div>
                            {!single && !disabled && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => remove(personId)}
                                    className="text-muted-foreground hover:text-destructive size-[44px]"
                                    aria-label={`Remove ${name} as owner`}
                                >
                                    <X aria-hidden="true" />
                                </Button>
                            )}
                        </div>
                    );
                })}
            </div>
            {draft?.invalid && (
                <p role="alert" className="text-destructive text-sm">
                    Enter 0 to 100 with up to two decimal places.
                </p>
            )}
            {!disabled && entries.length <= 1 && availablePeople.length === 0 && (
                <p className="text-muted-foreground text-sm">
                    Add someone in People to share ownership.
                </p>
            )}
            {!disabled && (availablePeople.length > 0 || entries.length > 1) && (
                <div className="flex flex-wrap items-center justify-between gap-x-1">
                    {availablePeople.length > 0 && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-[44px]"
                            aria-expanded={isAddingOwner}
                            onClick={() => setIsAddingOwner(!isAddingOwner)}
                        >
                            {isAddingOwner ? (
                                "Cancel"
                            ) : (
                                <>
                                    <Plus aria-hidden="true" />
                                    Add owner
                                </>
                            )}
                        </Button>
                    )}
                    {entries.length > 1 && (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="min-h-[44px] px-2 text-violet-700 dark:text-violet-300"
                            onClick={() => {
                                setDraft(null);
                                onChange(createEqualOwnerships(Object.keys(shares)));
                            }}
                        >
                            Split equally
                        </Button>
                    )}
                </div>
            )}
            {isAddingOwner && !disabled && availablePeople.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    {availablePeople.map((person) => (
                        <Button
                            key={person.id}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-[44px] max-w-full wrap-anywhere whitespace-normal"
                            onClick={() => {
                                onChange(addOwner(shares, person.id, 100 / (entries.length + 1)));
                                setIsAddingOwner(false);
                            }}
                        >
                            {resolvePersonDisplayName(person)}
                        </Button>
                    ))}
                </div>
            )}
            <div
                className={
                    single && validation.valid
                        ? "sr-only"
                        : "text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm tabular-nums"
                }
            >
                <span>Total: {validation.sum.toFixed(2)}%</span>
                {!validation.valid && !disabled && entries.length > 0 && (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                            onChange(
                                validation.sum > 0
                                    ? normalizeOwnerships(shares)
                                    : createEqualOwnerships(Object.keys(shares))
                            )
                        }
                    >
                        Normalize to 100%
                    </Button>
                )}
            </div>
            {!validation.valid && (
                <p role="alert" className="text-destructive text-sm">
                    {validation.error}
                </p>
            )}
        </div>
    );
}
