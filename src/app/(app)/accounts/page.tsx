"use client";

import { Plus } from "lucide-react";
import { useRef, useState } from "react";

import { AccountsTable } from "@/components/features/accounts";
import { VaultPageHeader } from "@/components/features/VaultPageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActivePeople, useVaultAction } from "@/lib/crdt/context";
import { DEFAULT_ACCOUNT } from "@/lib/crdt/defaults";
import type { AccountInput } from "@/lib/crdt/schema";
import { createEqualOwnerships } from "@/lib/domain/ownership";
import { asPercentage } from "@/types";

export default function AccountsPage() {
    const people = useActivePeople();
    const [draftName, setDraftName] = useState<string | null>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const addAccount = useVaultAction((state, name: string, personIds: string[]) => {
        const id = crypto.randomUUID();
        const shares = createEqualOwnerships(personIds);
        const account: AccountInput = {
            ...DEFAULT_ACCOUNT,
            id,
            name,
            ownerships: Object.fromEntries(
                Object.entries(shares).map(([personId, share]) => [personId, asPercentage(share)])
            )
        };
        // Loro creates container IDs when it inserts an account input into the draft.
        Object.assign(state.accounts, { [id]: account });
    });

    function closeForm() {
        setDraftName(null);
        requestAnimationFrame(() => trigger.current?.focus());
    }

    return (
        <div className="flex h-full min-w-0 flex-col">
            <VaultPageHeader
                width="wide"
                title="Accounts"
                description="Manage your financial accounts and ownership percentages."
                action={
                    <Button
                        ref={trigger}
                        variant="brand"
                        className={draftName == null ? undefined : "hidden"}
                        onClick={() => setDraftName("")}
                    >
                        <Plus aria-hidden="true" />
                        Add account
                    </Button>
                }
            />
            <div className="min-h-0 flex-1 overflow-auto md:p-6">
                {draftName != null && (
                    <form
                        aria-label="New account"
                        className="bg-card mb-4 flex max-w-5xl flex-wrap items-center gap-2 border-y p-3 md:rounded-lg md:border md:p-4"
                        onSubmit={(event) => {
                            event.preventDefault();
                            const name = draftName.trim();
                            if (!name) return;
                            const ids = Object.keys(people).filter((key) => key !== "$cid");
                            addAccount(name, ids);
                            closeForm();
                        }}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") closeForm();
                        }}
                    >
                        <Input
                            autoFocus
                            aria-label="Account name"
                            placeholder="Account name"
                            className="min-h-[44px] flex-[1_1_12rem] sm:max-w-sm"
                            value={draftName}
                            onChange={(event) => setDraftName(event.target.value)}
                        />
                        <div className="flex items-center gap-2">
                            <Button type="submit" variant="brand" disabled={!draftName.trim()}>
                                Add
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                className="min-h-[44px]"
                                onClick={closeForm}
                            >
                                Cancel
                            </Button>
                        </div>
                    </form>
                )}
                <AccountsTable className="max-w-5xl md:rounded-lg md:border" />
            </div>
        </div>
    );
}
