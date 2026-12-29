"use client";

/**
 * Vault Provider
 *
 * Wraps the app with the CRDT vault context, initializing the LoroDoc
 * and managing sync with IndexedDB and server.
 *
 * Flow:
 * 1. Get active vault ID from ActiveVaultProvider
 * 2. Fetch vault list to get encrypted vault key
 * 3. Decrypt vault key using session keys
 * 4. Create SyncManager and initialize (loads from IndexedDB/server)
 * 5. Provide CRDT state to children
 */

import sodium from "libsodium-wrappers";
import { LoroDoc } from "loro-crdt";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { VaultLoading } from "@/components/features/vault/VaultLoading";
import { useUnlockTransition } from "@/components/providers/unlock-transition";
import { useActiveVault } from "@/hooks/use-active-vault";
import { useIdentity } from "@/hooks/use-identity";
import { LOCK_EVENT } from "@/hooks/use-session-lock";
import { TypingSyncContext, useSyncStatusManager } from "@/hooks/use-sync-status";
import { useAuthGuard } from "@/lib/auth";
import { VaultProvider as BaseVaultProvider } from "@/lib/crdt/context";
import { getDefaultVaultState } from "@/lib/crdt/defaults";
import { ensureMemberPersonLinked, repairHydratedVaultDocument } from "@/lib/crdt/mirror";
import { VaultUndoCoordinator, VaultUndoProvider } from "@/lib/crdt/undo";
import { base64ToPrivateKey, initCrypto } from "@/lib/crypto";
import { startDelegation } from "@/lib/crypto/delegation";
import { unwrapMembershipKey, unwrapKeyHistory } from "@/lib/crypto/rekey";
import { getSession } from "@/lib/crypto/session";
import { createSyncManager, type SyncManager } from "@/lib/sync";
import { installLocalPersistenceSeam } from "@/lib/sync/local-persistence-seam";
import type { OutgoingOperation } from "@/lib/sync/operation-ranges";
import { trpc } from "@/lib/trpc";
import { clearPendingPersonLink, hasPendingPersonLink } from "@/lib/vault/pending-person-link";

interface VaultProviderProps {
    children: React.ReactNode;
    registerDisconnect?: (disconnect: () => Promise<void>) => () => void;
}

const subscribeToHydration = () => () => {};

function requestLock() {
    window.dispatchEvent(new Event(LOCK_EVENT));
}

/** Retain a failed manager across envelope changes until its encrypted edits are durable. */
export function createVaultManagerSlot<
    Manager extends Pick<SyncManager, "retryDurableEdits" | "disconnect">
>() {
    let current: Manager | null = null;
    let releasing: Promise<void> | null = null;
    let locking = false;
    function release(): Promise<void> {
        if (releasing) return releasing;
        if (!current) return Promise.resolve();
        const manager = current;
        releasing = manager
            .retryDurableEdits()
            .then(() => manager.disconnect())
            .then(() => {
                current = null;
            })
            .finally(() => {
                releasing = null;
            });
        return releasing;
    }
    return {
        current: () => current,
        locking: () => locking,
        attach(manager: Manager) {
            if (current || locking) throw new Error("Vault manager still in use");
            current = manager;
        },
        release,
        lock() {
            locking = true;
            return release();
        }
    };
}

/** Hydrate, repair, and durably flush before the provider exposes this document. */
export async function hydrateAndRepairVaultDocument(
    doc: LoroDoc,
    manager: Pick<SyncManager, "awaitLocalPersistence" | "forceSync" | "initialize"> &
        Partial<Pick<SyncManager, "document">>
): Promise<boolean> {
    await manager.initialize();
    const repaired = repairHydratedVaultDocument(manager.document ?? doc);
    if (repaired) {
        await manager.awaitLocalPersistence();
        await manager.forceSync();
    }
    return repaired;
}

/**
 * Provider component that initializes the vault LoroDoc and provides
 * CRDT state management to the app.
 */
export function VaultProvider({ children, registerDisconnect }: VaultProviderProps) {
    const isClient = useSyncExternalStore(
        subscribeToHydration,
        () => true,
        () => false
    );
    const [initializedVault, setInitializedVault] = useState<{
        vaultId: string;
        encryptedVaultKey: string;
        doc: LoroDoc;
        undoCoordinator: VaultUndoCoordinator;
        manager: SyncManager;
    } | null>(null);
    const [initFailure, setInitFailure] = useState<{
        vaultId: string;
        message: string;
    } | null>(null);

    // Get active vault from context
    const { activeVault, setActiveVault } = useActiveVault();
    const { pubkeyHash } = useAuthGuard({ redirect: false });

    // Depend on stable context callbacks, never on the reconstructed context value.
    const { setSyncState, setIsConnected, registerForceSync } = useSyncStatusManager();

    // Fetch the current identity's vaults even when local storage has no valid selection.
    // This lets us recover from stale identity-scoped browser state.
    const vaultListQuery = trpc.vault.list.useQuery();

    const [slot] = useState(() => createVaultManagerSlot<SyncManager>());
    useEffect(() => registerDisconnect?.(slot.lock), [registerDisconnect, slot]);
    useEffect(
        () => () => {
            void slot.release().catch(requestLock);
        },
        [slot]
    );

    // Publish the durability barrier for the E2E harness; a no-op in production builds. Declared
    // ahead of the initialization effect below so a live manager always implies a live seam. The
    // harness requires the seam on every route this provider serves and fails loudly without it
    // (`tests/e2e/helpers/persistence.ts`), so deleting this line breaks E2E rather than silently
    // reopening the lost-write class it closes.
    useEffect(() => installLocalPersistenceSeam(slot.current), [slot]);

    // Get tRPC utils for sync manager
    const trpcUtils = trpc.useUtils();
    const trpcUtilsRef = useRef(trpcUtils);
    useEffect(() => {
        trpcUtilsRef.current = trpcUtils;
    }, [trpcUtils]);
    // Sync reads go through the direct client, never the React Query cache. `utils.*.fetch()`
    // honours the 60s default `staleTime`, so a catch-up triggered by foregrounding or reconnecting
    // would be answered from cache and silently drop the very operations it exists to recover.
    const getSnapshot = useCallback(
        (input: { vaultId: string }) => trpcUtilsRef.current.client.sync.getSnapshot.query(input),
        []
    );
    const getRecoverySnapshot = useCallback(
        (input: { vaultId: string; index: number }) =>
            trpcUtilsRef.current.client.sync.getRecoverySnapshot.query(input),
        []
    );
    const getUpdates = useCallback(
        (input: { vaultId: string; versionVector: string; hasUnpushed: boolean }) =>
            trpcUtilsRef.current.client.sync.getUpdates.query(input),
        []
    );
    const pushUpdates = useCallback(
        (input: { vaultId: string; keyVersion: number; ops: OutgoingOperation[] }) =>
            trpcUtilsRef.current.client.sync.pushUpdates.mutate(input),
        []
    );
    const pushSnapshot = useCallback(
        (input: {
            vaultId: string;
            keyVersion: number;
            encryptedData: string;
            versionVector: string;
        }) => trpcUtilsRef.current.client.sync.pushSnapshot.mutate(input),
        []
    );

    const vaultId = activeVault?.id ?? null;
    const encryptedVaultKey =
        vaultListQuery.data?.vaults.find((vault) => vault.id === vaultId)?.encryptedVaultKey ??
        null;

    // Reconcile the persisted selection with vaults the current identity can access.
    // Without this, a vault ID left by another identity makes initialization return early
    // forever and the app displays an endless spinner.
    useEffect(() => {
        if (!isClient || !vaultListQuery.data) return;

        const vaults = vaultListQuery.data.vaults;
        if (vaults.length === 0) {
            return;
        }

        const activeVaultIsAccessible = vaults.some((vault) => vault.id === activeVault?.id);
        if (!activeVaultIsAccessible) {
            setActiveVault({ id: vaults[0].id });
        }
    }, [isClient, activeVault?.id, setActiveVault, vaultListQuery.data]);

    // Initialize SyncManager when we have vault info
    useEffect(() => {
        // Drain even if access was removed and there is no replacement envelope.
        const released = slot.release();
        if (!isClient || !vaultId || !encryptedVaultKey || !pubkeyHash) {
            void released.catch(requestLock);
            return;
        }
        const initializingVaultId = vaultId;
        const selectedEnvelope = encryptedVaultKey;

        const initializingPubkeyHash = pubkeyHash;

        let cancelled = false;
        let effectManager: SyncManager | null = null;
        let effectUndoCoordinator: VaultUndoCoordinator | null = null;
        const stopped = () => cancelled || slot.locking();

        async function initialize() {
            try {
                await released;
            } catch {
                requestLock();
                return;
            }
            if (stopped()) return;
            try {
                await initCrypto();
                const session = getSession();
                if (!session) {
                    throw new Error("No session - user must be authenticated");
                }
                if (session.pubkeyHash !== initializingPubkeyHash) {
                    throw new Error("Authenticated identity changed during vault initialization");
                }

                const details = await trpcUtilsRef.current.client.vault.get.query({
                    vaultId: initializingVaultId
                });
                if (stopped()) return;
                const encSecretKeyBytes = base64ToPrivateKey(session.encSecretKey);
                const vaultKey = await unwrapMembershipKey(
                    details.encryptedVaultKey,
                    session.encPublicKey,
                    encSecretKeyBytes
                ).finally(() => sodium.memzero(encSecretKeyBytes));
                if (stopped()) return;

                const previousKeys = await unwrapKeyHistory(
                    vaultKey,
                    details.keyVersion,
                    details.keyHistory
                );
                await startDelegation(
                    session,
                    initializingVaultId,
                    details.keyVersion,
                    vaultKey,
                    stopped
                );
                if (stopped()) return;

                // Create LoroDoc
                const doc = new LoroDoc();

                // Create SyncManager
                const manager = createSyncManager({
                    vaultId: initializingVaultId,
                    pubkeyHash: initializingPubkeyHash,
                    vaultKey,
                    keyVersion: details.keyVersion,
                    previousKeys,
                    onKeyVersionConflict: () => {
                        if (stopped()) return;
                        requestLock();
                    },
                    doc,
                    trpc: {
                        sync: {
                            getSnapshot: {
                                query: getSnapshot
                            },
                            getRecoverySnapshot: { query: getRecoverySnapshot },
                            getUpdates: {
                                query: getUpdates
                            },
                            pushUpdates: {
                                mutate: pushUpdates
                            },
                            pushSnapshot: {
                                mutate: pushSnapshot
                            }
                        }
                    },
                    onSyncStateChange: (state) => {
                        setSyncState(state);
                    },
                    onError: () => {
                        console.error("SyncManager error");
                    }
                });

                effectManager = manager;
                slot.attach(manager);

                // Load durable state, repair it under system origin, and flush before first read.
                await hydrateAndRepairVaultDocument(doc, manager);
                if (stopped()) return;

                // A member who just accepted an invite has no seeded Person (the
                // owner's is seeded at vault creation). Materialize it when the
                // shared vault opens after acceptance (HS-012). The reconcile is
                // idempotent and re-runnable: gating on the acceptance marker keeps
                // ordinary re-opens (and out-of-band fixture members) from emitting
                // a redundant synced vault_updates op, while ensureMemberPersonLinked's
                // deterministic person id lets refreshes and concurrent tabs
                // converge on one Person. A joining member never adopts the seeded
                // default Person, so adoptDefaultPerson is false. The marker is
                // retired only after the Person is durably present; if forceSync
                // throws we never reach the clear, so the next open retries.
                if (hasPendingPersonLink(initializingVaultId)) {
                    const linkedChanged = ensureMemberPersonLinked(
                        manager.document,
                        initializingPubkeyHash,
                        false
                    );
                    if (linkedChanged) {
                        await manager.awaitLocalPersistence();
                        await manager.forceSync();
                    }
                    clearPendingPersonLink(initializingVaultId);
                }

                if (stopped()) return;

                const undoCoordinator = new VaultUndoCoordinator(manager.document);
                effectUndoCoordinator = undoCoordinator;
                setInitializedVault({
                    vaultId: initializingVaultId,
                    encryptedVaultKey: selectedEnvelope,
                    doc: manager.document,
                    manager,
                    undoCoordinator
                });
                setInitFailure(null);
                setIsConnected(true);

                // Register force sync handler
                registerForceSync(async () => {
                    await manager.forceSync();
                    await manager.awaitDurableEdits();
                });
            } catch (error) {
                effectUndoCoordinator?.dispose();
                effectUndoCoordinator = null;
                if (effectManager && slot.current() === effectManager) {
                    await slot.release().catch(requestLock);
                }
                if (!stopped()) {
                    console.error("Failed to initialize vault");
                    setInitializedVault(null);
                    setInitFailure({
                        vaultId: initializingVaultId,
                        message:
                            error instanceof Error ? error.message : "Failed to initialize vault"
                    });
                }
            }
        }

        void initialize();

        return () => {
            cancelled = true;
            effectUndoCoordinator?.dispose();
            effectUndoCoordinator = null;
            setIsConnected(false);
        };
    }, [
        isClient,
        vaultId,
        encryptedVaultKey,
        pubkeyHash,
        getSnapshot,
        getRecoverySnapshot,
        getUpdates,
        pushUpdates,
        pushSnapshot,
        setSyncState,
        setIsConnected,
        registerForceSync,
        slot
    ]);

    // Loading state
    if (!isClient) {
        return <VaultLoading />;
    }

    // Loading vault data
    if (vaultListQuery.isLoading) {
        return <VaultLoading />;
    }

    if (vaultListQuery.isError) {
        return (
            <div className="flex h-screen flex-col items-center justify-center gap-4">
                <p className="text-destructive">Failed to load vaults</p>
                <UnlockResult failed />
                <button type="button" className="underline" onClick={requestLock}>
                    Unlock again
                </button>
            </div>
        );
    }

    if (!vaultListQuery.data) {
        return <VaultLoading />;
    }

    // Wait for the reconciliation effect to select an accessible vault. If the
    // identity truly has none, show a terminal state rather than spinning forever.
    if (!activeVault?.id) {
        if (vaultListQuery.data.vaults.length > 0) {
            return <VaultLoading />;
        }

        return (
            <div className="flex h-screen items-center justify-center">
                <p className="text-muted-foreground">No vault available</p>
                <UnlockResult failed />
            </div>
        );
    }

    const initError = initFailure?.vaultId === activeVault.id ? initFailure.message : null;

    // Error state
    if (initError) {
        return (
            <div className="flex h-screen flex-col items-center justify-center gap-4">
                <p className="text-destructive">Failed to load vault</p>
                <UnlockResult failed />
                <button type="button" className="underline" onClick={requestLock}>
                    Unlock again
                </button>
            </div>
        );
    }

    // Waiting for initialization
    const activeInitializedVault =
        initializedVault?.vaultId === activeVault.id &&
        initializedVault.encryptedVaultKey === encryptedVaultKey
            ? initializedVault
            : null;
    if (!activeInitializedVault) {
        return <VaultLoading />;
    }

    return (
        <BaseVaultProvider
            doc={activeInitializedVault.doc}
            initialState={getDefaultVaultState()}
            debug={process.env.NODE_ENV === "development"}
        >
            <VaultUndoProvider coordinator={activeInitializedVault.undoCoordinator}>
                <UnlockResult />
                <TypingSyncContext value={activeInitializedVault.manager}>
                    {children}
                </TypingSyncContext>
            </VaultUndoProvider>
        </BaseVaultProvider>
    );
}

// Only an explicit unlock owns a transition. Other vault loads keep their normal error UI.
function UnlockResult({ failed = false }: { failed?: boolean }) {
    const { phase, setPhase } = useUnlockTransition();
    useEffect(() => {
        if (!failed && phase === "pending") setPhase("ready");
    }, [failed, phase, setPhase]);
    return failed && phase === "pending" ? <ReturnToUnlock /> : null;
}

function ReturnToUnlock() {
    const { lock } = useIdentity();
    const { setPhase } = useUnlockTransition();
    const router = useRouter();
    useEffect(() => {
        lock();
        setPhase("relocking");
        router.replace("/unlock");
    }, [lock, setPhase, router]);
    return null;
}
