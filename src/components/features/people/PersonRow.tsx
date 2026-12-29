"use client";

/**
 * PersonRow Component
 *
 * Individual row in the people list with inline editing support.
 * Shows person's name, linked identity status, and actions.
 */

import { Check, Link2, Trash2, User } from "lucide-react";
import { useCallback, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InlineTextField } from "@/components/ui/inline-text-field";
import { resolvePersonDisplayName } from "@/lib/crdt/person";
import type { Person } from "@/lib/crdt/schema";
import { cn } from "@/lib/utils";

export interface PersonRowProps {
    /** Person data */
    person: Person;
    /** Current user's pubkeyHash (to show "You" badge) */
    currentUserPubkeyHash?: string;
    /** Callback when person is updated */
    onUpdate: (id: string, data: Partial<Person>) => void;
    /** Callback when person is deleted */
    onDelete: (id: string) => void;
    /** Whether this person can be deleted (not if they have transactions) */
    canDelete?: boolean;
    /** Additional CSS classes */
    className?: string;
}

/**
 * Person row component with inline editing.
 */
export function PersonRow({
    person,
    currentUserPubkeyHash,
    onUpdate,
    onDelete,
    canDelete = true,
    className
}: PersonRowProps) {
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

    // Check if this person is the current user
    const isCurrentUser = person.linkedUserId === currentUserPubkeyHash;

    // Check if person is linked to an identity
    const isLinked = Boolean(person.linkedUserId);

    // Handle delete confirmation
    const handleDeleteClick = useCallback(() => {
        if (showDeleteConfirm) {
            onDelete(person.id);
            setShowDeleteConfirm(false);
        } else {
            setShowDeleteConfirm(true);
        }
    }, [person.id, onDelete, showDeleteConfirm]);

    // Cancel delete confirmation after a timeout
    const handleDeleteCancel = useCallback(() => {
        setShowDeleteConfirm(false);
    }, []);

    return (
        <div
            role="group"
            aria-label={resolvePersonDisplayName(person)}
            className={cn(
                "bg-card flex items-center gap-2 rounded-lg border p-2 transition-colors sm:gap-3 sm:p-4",
                "hover:bg-muted/30",
                className
            )}
        >
            {/* Person icon */}
            <div className="bg-muted flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
                <User className="text-muted-foreground h-5 w-5" />
            </div>

            {/* Name section */}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center gap-2">
                    <InlineTextField
                        label="Person name"
                        value={person.name ?? ""}
                        display={resolvePersonDisplayName(person)}
                        className="min-h-[44px] min-w-0 text-left font-medium wrap-anywhere whitespace-normal"
                        inputClassName="min-h-[44px] min-w-0"
                        onSave={(name) => {
                            if (name) onUpdate(person.id, { name });
                        }}
                    />
                    {isCurrentUser && <Badge variant="secondary">You</Badge>}
                    {isLinked && !isCurrentUser && (
                        <Badge variant="outline" className="gap-1">
                            <Link2 className="size-3" aria-hidden="true" />
                            Linked
                        </Badge>
                    )}
                </div>
                {/* Linked identity info */}
                {isLinked && (
                    <span className="text-muted-foreground px-1 text-xs">
                        {isCurrentUser ? "Your identity" : "Linked identity"}
                    </span>
                )}
            </div>

            {canDelete && !isLinked && (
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
            )}
        </div>
    );
}
