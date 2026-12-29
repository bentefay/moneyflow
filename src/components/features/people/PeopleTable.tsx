"use client";

/**
 * PeopleTable Component
 *
 * Container component for managing people in the vault.
 * Includes list of people, add new person, and invite link generation.
 */

import { Check, Plus, Users, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { useDescriptionAliasLookup } from "@/components/features/description-aliases/useDescriptionAliasLookup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNewRowsFirst } from "@/hooks/use-new-rows-first";
import { useDescriptionAliases, useVaultAction, useVaultSelector } from "@/lib/crdt/context";
import { resolvePersonDisplayName } from "@/lib/crdt/person";
import { getAllTransactions } from "@/lib/crdt/queries";
import type { Person, PersonInput } from "@/lib/crdt/schema";
import { getEntriesOfLoroMap } from "@/lib/crdt/utils";
import { getSessionPubkeyHash } from "@/lib/crypto/session";
import { cn } from "@/lib/utils";

import { insertIntoDraftRecord } from "../draft-record";
import { BalanceSummary } from "./BalanceSummary";
import { PersonRow, PersonRowFrame } from "./PersonRow";

export interface PeopleTableProps {
    /** Additional CSS classes */
    className?: string;
}

/**
 * Main people management component.
 *
 * Membership and invites live in Vault Settings (see AccessMembersSection);
 * this table manages only the vault's encrypted people/financial state.
 */
export function PeopleTable({ className }: PeopleTableProps) {
    const { pin, orderRows } = useNewRowsFirst();
    const [isAdding, setIsAdding] = useState(false);
    const [newPersonName, setNewPersonName] = useState("");

    // Get current user's pubkeyHash
    const currentUserPubkeyHash = getSessionPubkeyHash();

    // Get people from CRDT state
    const people = useVaultSelector((state) => state.people);
    const transactions = useVaultSelector((state) => state.transactions);
    const statuses = useVaultSelector((state) => state.statuses);
    const accounts = useVaultSelector((state) => state.accounts);
    const preferences = useVaultSelector((state) => state.preferences);
    const aliases = useDescriptionAliases();
    const aliasLookup = useDescriptionAliasLookup(aliases);

    // Settlement source rows show the resolved alias when a transaction has one (P11C).
    const transactionDescriptions = useMemo(() => {
        const map = new Map<string, string>();
        for (const transaction of getAllTransactions(transactions)) {
            const aliasId = transaction.descriptionAliasId;
            const resolved = aliasId == null ? undefined : aliasLookup.resolve(aliasId);
            if (resolved != null) map.set(transaction.id, resolved.name);
        }
        return map;
    }, [aliasLookup, transactions]);

    const resolveDescription = useCallback(
        (transactionId: string, description: string) =>
            transactionDescriptions.get(transactionId) ?? description,
        [transactionDescriptions]
    );

    // Create CRDT mutation action
    const updateVault = useVaultAction(
        (
            draft,
            action: { type: "add" | "update" | "delete"; id: string; data?: Partial<PersonInput> }
        ) => {
            switch (action.type) {
                case "add":
                    if (action.data) {
                        insertIntoDraftRecord(draft.people, action.id, action.data);
                    }
                    break;
                case "update":
                    if (draft.people[action.id] && action.data) {
                        Object.assign(draft.people[action.id], action.data);
                    }
                    break;
                case "delete":
                    if (draft.people[action.id]) {
                        draft.people[action.id].deletedAt = Temporal.Now.instant();
                    }
                    break;
            }
        },
        []
    );

    // Get list of active people (not deleted)
    const activePeople = useMemo(() => {
        return getEntriesOfLoroMap(people)
            .filter(([, person]) => person && !person.deletedAt)
            .map(([id, person]) => ({ ...person, id }))
            .sort((a, b) => resolvePersonDisplayName(a).localeCompare(resolvePersonDisplayName(b)));
    }, [people]);

    // Check if a person has transactions (can't delete if so)
    const personHasTransactions = useCallback(
        (personId: string): boolean => {
            for (const tx of getAllTransactions(transactions)) {
                if (!tx.deletedAt && tx.allocations && personId in tx.allocations) {
                    return true;
                }
            }
            return false;
        },
        [transactions]
    );

    // Find current user's person ID
    const currentPersonId = useMemo(() => {
        for (const person of activePeople) {
            if (person.linkedUserId === currentUserPubkeyHash) {
                return person.id;
            }
        }
        return undefined;
    }, [activePeople, currentUserPubkeyHash]);

    // Handle adding a new person
    const handleAdd = useCallback(() => {
        if (!newPersonName.trim()) return;

        const id = crypto.randomUUID();
        updateVault({
            type: "add",
            id,
            data: {
                id,
                name: newPersonName.trim()
            }
        });

        pin(id);
        setNewPersonName("");
        setIsAdding(false);
    }, [newPersonName, updateVault, pin]);

    // Handle updating a person
    const handleUpdate = useCallback(
        (id: string, data: Partial<Person>) => {
            updateVault({ type: "update", id, data });
        },
        [updateVault]
    );

    // Handle deleting a person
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
                setNewPersonName("");
            }
        },
        [handleAdd]
    );

    return (
        <div className={cn("space-y-6", className)}>
            {/* Header */}
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <Users className="h-5 w-5" />
                    <h2 className="text-lg font-semibold">Participants</h2>
                    <span className="text-muted-foreground text-sm">({activePeople.length})</span>
                </div>

                <Button disabled={isAdding} variant="brand" onClick={() => setIsAdding(true)}>
                    <Plus className="size-4" />
                    Add Person
                </Button>
            </div>
            <div className="space-y-2">
                {isAdding && (
                    <PersonRowFrame label="New person">
                        <Input
                            value={newPersonName}
                            onChange={(e) => setNewPersonName(e.target.value)}
                            onKeyDown={handleAddKeyDown}
                            placeholder="Enter person's name"
                            aria-label="New person name"
                            className="min-h-[44px] min-w-0 flex-1 px-1 font-medium"
                            autoFocus
                        />
                        <Button
                            className="min-h-[44px] max-sm:size-[44px] max-sm:p-0"
                            variant="brand"
                            onClick={handleAdd}
                            disabled={!newPersonName.trim()}
                        >
                            <Check className="sm:hidden" aria-hidden="true" />
                            <span className="max-sm:sr-only">Add</span>
                        </Button>
                        <Button
                            className="min-h-[44px] max-sm:size-[44px] max-sm:p-0"
                            variant="ghost"
                            onClick={() => {
                                setIsAdding(false);
                                setNewPersonName("");
                            }}
                        >
                            <X className="sm:hidden" aria-hidden="true" />
                            <span className="max-sm:sr-only">Cancel</span>
                        </Button>
                    </PersonRowFrame>
                )}
                {activePeople.length === 0 && !isAdding ? (
                    <p className="text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm">
                        No people added yet. Add a person to track expenses and allocations.
                    </p>
                ) : (
                    orderRows(activePeople).map((person) => (
                        <PersonRow
                            key={person.id}
                            person={person}
                            currentUserPubkeyHash={currentUserPubkeyHash || undefined}
                            onUpdate={handleUpdate}
                            onDelete={handleDelete}
                            canDelete={!personHasTransactions(person.id)}
                        />
                    ))
                )}
            </div>

            {/* Settlement summary */}
            <BalanceSummary
                accounts={accounts}
                people={people}
                transactions={transactions}
                statuses={statuses}
                currentPersonId={currentPersonId}
                resolveDescription={resolveDescription}
                vaultDefaultCurrency={preferences.defaultCurrency}
            />
        </div>
    );
}
