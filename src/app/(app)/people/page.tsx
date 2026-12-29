"use client";

/**
 * People Page
 *
 * Main people view for managing vault members, invite links,
 * and settlement balances.
 */

import { UserPlus } from "lucide-react";
import Link from "next/link";

import { PeopleTable } from "@/components/features/people";
import { Button } from "@/components/ui/button";
import { useActiveVault } from "@/hooks/use-active-vault";
import { trpc } from "@/lib/trpc";

/**
 * People page component.
 *
 * Membership and invites are managed in Vault Settings; this page manages only
 * the vault's encrypted people/financial state.
 */
export default function PeoplePage() {
    const { activeVault } = useActiveVault();

    const vaults = trpc.vault.list.useQuery();
    const isOwner = vaults.data?.vaults.some(
        (vault) => vault.id === activeVault?.id && vault.role === "owner"
    );

    return (
        <div className="flex h-full flex-col">
            {/* Page header */}
            <div className="border-b px-3 py-4 md:px-6">
                <h1 className="text-2xl font-semibold">People</h1>
                <p className="text-muted-foreground mt-1 text-sm">
                    Add people to split expenses and see who owes whom. Adding someone here doesn’t
                    give them vault access.
                </p>
            </div>

            {/* People table */}
            <div className="flex-1 overflow-auto px-3 py-6 md:px-6">
                {activeVault?.id ? (
                    <div className="max-w-3xl space-y-6">
                        <PeopleTable />
                        {isOwner && (
                            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
                                <div className="max-w-md">
                                    <h2 className="font-semibold">Share this vault</h2>
                                    <p className="text-muted-foreground text-sm">
                                        An invitation lets someone open the vault and edit shared
                                        transactions.
                                    </p>
                                </div>
                                <Button asChild variant="outline" className="min-h-[44px]">
                                    <Link href="/settings#access">
                                        <UserPlus aria-hidden="true" /> Invite to vault
                                    </Link>
                                </Button>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="flex h-full items-center justify-center">
                        <p className="text-muted-foreground">
                            No vault selected. Select or create a vault first.
                        </p>
                    </div>
                )}
            </div>
        </div>
    );
}
