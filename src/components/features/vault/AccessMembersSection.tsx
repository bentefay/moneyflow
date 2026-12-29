"use client";

/**
 * AccessMembersSection Component
 *
 * Authoritative membership surface for a vault (per D-013: Vault Settings owns
 * Members and Invites; the People page holds only encrypted financial state).
 *
 * Owners can:
 * - Generate invite links (real vault-key wrapping via {@link InviteLinkGenerator}).
 * - See and revoke pending invites.
 * - See and remove members (except themselves).
 *
 * Non-owners see the member roster read-only.
 */

import { Loader2, Users, X } from "lucide-react";
import { useCallback, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { InviteLinkGenerator } from "@/components/features/people";
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useSyncStatus } from "@/hooks/use-sync-status";
import { useVaultAccess } from "@/hooks/use-vault-access";
import { usePeople } from "@/lib/crdt/context";
import { memberDisplayLabel, resolveMemberDisplayName } from "@/lib/crdt/person";
import { prepareMemberRemoval } from "@/lib/crypto/rekey";
import { getSessionPubkeyHash, getSession, forgetDelegation } from "@/lib/crypto/session";
import { trpc } from "@/lib/trpc/client";

/** Format an ISO instant as a human-friendly local date-time. */
function formatInstant(iso: string): string {
    return Temporal.Instant.from(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short"
    });
}

export interface AccessMembersSectionProps {
    /** Additional CSS classes */
    className?: string;
}

/**
 * Members and invites management section for the Vault Settings page.
 */
export function AccessMembersSection({ className }: AccessMembersSectionProps) {
    const { vaultId, keyVersion, isOwner, vaultKey, encSecretKey, isLoading } = useVaultAccess();
    const { forceSync, isConnected } = useSyncStatus();
    const [removal, setRemoval] = useState<{ vaultId: string; hash: string; name: string } | null>(
        null
    );
    const [removing, setRemoving] = useState(false);
    const [removalError, setRemovalError] = useState<string | null>(null);
    const currentUserPubkeyHash = getSessionPubkeyHash();
    // Members are identified by name, never by their pubkeyHash (UR-006). Membership is
    // server-authorized identity and the people map is encrypted vault state, so the roster and
    // the names come from different sources and are joined here on the member's pubkeyHash.
    // Same helper as the presence avatars, so the two surfaces cannot drift apart.
    const people = usePeople();

    const utils = trpc.useUtils();

    const membersQuery = trpc.membership.list.useQuery(
        { vaultId: vaultId ?? "" },
        { enabled: vaultId != null }
    );
    const invitesQuery = trpc.invite.list.useQuery(
        { vaultId: vaultId ?? "" },
        { enabled: vaultId != null && isOwner }
    );

    const removeMutation = trpc.membership.remove.useMutation();
    async function confirmRemoval() {
        if (
            !removal ||
            vaultId !== removal.vaultId ||
            !isOwner ||
            !vaultKey ||
            !keyVersion ||
            removing
        )
            return;
        if (!navigator.onLine || !isConnected) {
            setRemovalError("Reconnect to the internet before removing a member.");
            return;
        }
        const session = getSession();
        if (!session || session.delegationId || session.pubkeyHash !== currentUserPubkeyHash)
            return;
        setRemoving(true);
        setRemovalError(null);
        try {
            await forceSync();
            const { members } = await utils.client.membership.list.query({ vaultId });
            const rotation = await prepareMemberRemoval(members, removal.hash, session, vaultKey);
            if (getSession() !== session || !navigator.onLine) throw new Error("Session changed");
            await removeMutation.mutateAsync({
                vaultId,
                pubkeyHash: removal.hash,
                expectedKeyVersion: keyVersion,
                ...rotation
            });
            if (getSession() !== session) return;
            forgetDelegation();
            setRemoval(null);
            await Promise.all([
                utils.vault.list.invalidate(),
                utils.vault.get.invalidate({ vaultId }),
                utils.membership.list.invalidate({ vaultId }),
                utils.invite.list.invalidate({ vaultId })
            ]);
        } catch {
            setRemovalError(
                "Could not confirm removal. Check your connection and refresh the member list before trying again."
            );
        } finally {
            setRemoving(false);
        }
    }
    const revokeMutation = trpc.invite.revoke.useMutation({
        onSuccess: () => {
            if (vaultId != null) void utils.invite.list.invalidate({ vaultId });
        }
    });

    const refreshInvites = useCallback(() => {
        if (vaultId != null) void utils.invite.list.invalidate({ vaultId });
    }, [utils, vaultId]);

    if (vaultId == null) {
        return null;
    }

    return (
        <section className={className}>
            <div className="mb-4 flex items-center gap-2">
                <Users className="h-5 w-5" />
                <h2 className="text-lg font-semibold">Access &amp; Members</h2>
            </div>

            {/* Invite generation (owners only). InviteLinkGenerator self-guards on isOwner. */}
            {isOwner && vaultKey && encSecretKey && keyVersion != null && (
                <div className="mb-6 max-w-md">
                    <InviteLinkGenerator
                        key={vaultId + keyVersion}
                        keyVersion={keyVersion}
                        vaultId={vaultId}
                        vaultKey={vaultKey}
                        encSecretKey={encSecretKey}
                        isOwner={isOwner}
                        onInviteCreated={refreshInvites}
                    />
                </div>
            )}

            {/* Member roster */}
            <div className="mb-6 max-w-md">
                <h3 className="mb-2 text-sm font-medium">Members</h3>
                {isOwner && (
                    <p className="text-muted-foreground mb-2 text-xs">
                        Removing a member changes the vault key. They can still read data they
                        already downloaded.
                    </p>
                )}
                {isLoading || membersQuery.isLoading ? (
                    <div className="flex items-center gap-2 py-4">
                        <Loader2 className="text-muted-foreground h-4 w-4 animate-spin" />
                        <span className="text-muted-foreground text-sm">Loading members…</span>
                    </div>
                ) : membersQuery.isError ? (
                    <p className="text-destructive text-sm">Unable to load members.</p>
                ) : (
                    <ul className="space-y-2">
                        {(membersQuery.data?.members ?? []).map((member) => {
                            const isSelf = member.pubkeyHash === currentUserPubkeyHash;
                            // One binding drives the visible label and the accessible name, so
                            // the two cannot diverge and neither can carry hash characters.
                            const memberLabel = memberDisplayLabel(
                                resolveMemberDisplayName(people, member.pubkeyHash)
                            );
                            return (
                                <li
                                    key={member.pubkeyHash}
                                    className="bg-card flex items-center justify-between rounded-lg border p-3"
                                >
                                    <div className="flex min-w-0 flex-col wrap-anywhere">
                                        <span className="text-sm">
                                            {memberLabel}
                                            {isSelf && (
                                                <span className="text-muted-foreground ml-2">
                                                    (you)
                                                </span>
                                            )}
                                        </span>
                                        <span className="text-muted-foreground text-xs capitalize">
                                            {member.role}
                                        </span>
                                    </div>
                                    {isOwner && !isSelf && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="size-[44px]"
                                            disabled={removing || !vaultKey || !keyVersion}
                                            onClick={() => {
                                                setRemovalError(null);
                                                setRemoval({
                                                    vaultId,
                                                    hash: member.pubkeyHash,
                                                    name: memberLabel
                                                });
                                            }}
                                            aria-label={`Remove member ${memberLabel}`}
                                        >
                                            <X className="h-4 w-4" />
                                        </Button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>

            <AlertDialog
                open={isOwner && removal?.vaultId === vaultId}
                onOpenChange={(open) => {
                    if (!open && !removing) setRemoval(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Remove {removal?.name}?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This changes the vault key, cancels all pending invitations and ends
                            existing vault sessions. Other devices will need to reconnect and unlock
                            again. Previously downloaded data stays readable.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {removalError && (
                        <p role="alert" className="text-destructive text-sm">
                            {removalError}
                        </p>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
                        <Button
                            variant="destructive"
                            disabled={removing || !vaultKey || !keyVersion}
                            onClick={() => void confirmRemoval()}
                        >
                            {removing ? "Removing…" : "Remove member"}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Pending invites (owners only) */}
            {isOwner && (
                <div className="max-w-md">
                    <h3 className="mb-2 text-sm font-medium">Pending Invites</h3>
                    {invitesQuery.isLoading ? (
                        <div className="flex items-center gap-2 py-4">
                            <Loader2 className="text-muted-foreground h-4 w-4 animate-spin" />
                            <span className="text-muted-foreground text-sm">Loading invites…</span>
                        </div>
                    ) : invitesQuery.isError ? (
                        <p className="text-destructive text-sm">Unable to load invites.</p>
                    ) : (invitesQuery.data ?? []).length === 0 ? (
                        <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">
                            No pending invites.
                        </p>
                    ) : (
                        <ul className="space-y-2">
                            {(invitesQuery.data ?? []).map((invite) => (
                                <li
                                    key={invite.id}
                                    className="bg-card flex items-center justify-between rounded-lg border p-3"
                                >
                                    <div className="flex min-w-0 flex-col wrap-anywhere">
                                        <span className="text-sm capitalize">{invite.role}</span>
                                        <span className="text-muted-foreground text-xs">
                                            {invite.isExpired
                                                ? "Expired"
                                                : `Expires ${formatInstant(invite.expiresAt)}`}
                                        </span>
                                    </div>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="size-[44px]"
                                        disabled={revokeMutation.isPending}
                                        onClick={() =>
                                            revokeMutation.mutate({ inviteId: invite.id })
                                        }
                                        aria-label="Revoke invite"
                                    >
                                        <X className="h-4 w-4" />
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </section>
    );
}
