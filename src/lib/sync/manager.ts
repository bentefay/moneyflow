/**
 * Sync Manager
 *
 * Coordinates sending and receiving encrypted CRDT updates.
 * Uses the new persistence architecture (Phase 6a):
 *
 * - IndexedDB: Immediate writes on every change, ops tracked with `pushed` flag
 * - Server sync: Throttled (2s via lodash-es), batch push of unpushed ops
 * - Snapshots: Client creates when threshold exceeded (500 ops or 5MB)
 *
 * Flow:
 * 1. subscribeLocalUpdates fires after each loro-mirror commit
 * 2. Op encrypted & saved to IndexedDB immediately
 * 3. Throttled server sync pushes all unpushed ops
 * 4. On visibilitychange/beforeunload, flush pending sync
 */

import { throttle } from "lodash-es";
import { decodeImportBlobMeta, LoroDoc } from "loro-crdt";

import { repairHydratedVaultDocument } from "@/lib/crdt/mirror";
import {
    createEncryptedShallowSnapshot,
    decryptUpdate,
    loadEncryptedSnapshot
} from "@/lib/crdt/snapshot";
import { getVersionEncoded } from "@/lib/crdt/sync";
import { createVaultRealtimeSync, type VaultRealtimeSync } from "@/lib/supabase/realtime";

import { operationRanges, type OutgoingOperation } from "./operation-ranges";
import {
    appendOp,
    countOpsSinceSnapshot,
    getUnpushedOps,
    hasUnpushedOps,
    loadLocalSnapshot,
    markOpsPushed,
    type LocalUpdate,
    replacePendingCiphertext,
    saveLocalSnapshot
} from "./persistence";
import { recoveryCeiling } from "./recovery-ceiling";
import { PRIOR_SNAPSHOT_COUNT } from "./snapshot-retention";
import { prepareTypingUploads } from "./typing";

/** Ops count threshold for creating snapshot */
const SNAPSHOT_OP_THRESHOLD = 500;
/** Bytes threshold for creating snapshot (5MB) */
const SNAPSHOT_BYTE_THRESHOLD = 5 * 1024 * 1024;
/** Server sync throttle interval (ms) */
const SERVER_SYNC_THROTTLE_MS = 2000;
const LOCAL_CACHE_GRACE_MS = 250;
const BASE64_BYTE_CHUNK_SIZE = 0x8000;

class UnreadableVaultData extends Error {}
class TrimmedHistory extends Error {
    constructor(
        message: string,
        readonly affectedUpdate?: string
    ) {
        super(message);
    }
}

interface RecoveryUpdate {
    encryptedData: string;
    queuedCeiling?: string;
}

interface OperationPage {
    type: "ops";
    hasGenesis?: boolean;
    ops: Array<{ id: string; encryptedData: string }>;
}

function encodeBytesAsBase64(bytes: Uint8Array): string {
    const chunks: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += BASE64_BYTE_CHUNK_SIZE) {
        chunks.push(
            String.fromCharCode(...bytes.subarray(offset, offset + BASE64_BYTE_CHUNK_SIZE))
        );
    }
    return btoa(chunks.join(""));
}

function projectTransactionAliasReferences(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(projectTransactionAliasReferences);
    if (typeof value !== "object" || value == null) return undefined;

    const projected = Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .flatMap(([key, entry]): Array<[string, unknown]> => {
            if (key === "id" || key === "descriptionAliasId" || key === "deletedAt") {
                return [[key, entry]];
            }
            const child = projectTransactionAliasReferences(entry);
            return child == null ? [] : [[key, child]];
        });
    return projected.length === 0 ? undefined : Object.fromEntries(projected);
}

function hasAliasInvariantChange(live: LoroDoc, staged: LoroDoc): boolean {
    const liveAliases = JSON.stringify(live.getMap("descriptionAliases").toJSON());
    const stagedAliases = JSON.stringify(staged.getMap("descriptionAliases").toJSON());
    if (liveAliases !== stagedAliases) return true;

    const liveReferences = projectTransactionAliasReferences(live.getMap("transactions").toJSON());
    const stagedReferences = projectTransactionAliasReferences(
        staged.getMap("transactions").toJSON()
    );
    return JSON.stringify(liveReferences) !== JSON.stringify(stagedReferences);
}

/**
 * Options for creating a sync manager.
 */
export interface SyncManagerOptions {
    /** The vault ID to sync */
    vaultId: string;
    /** The user's pubkey hash */
    pubkeyHash: string;
    /** The vault encryption key */
    vaultKey: Uint8Array;
    /** New writes always use this version. Retired keys are newest first and read only. */
    keyVersion?: number;
    previousKeys?: readonly Uint8Array[];
    onKeyVersionConflict?: () => void;
    /** The Loro document to sync */
    doc: LoroDoc;
    /** tRPC client for server communication */
    trpc?: {
        sync: {
            getSnapshot: {
                query: (input: { vaultId: string }) => Promise<{
                    encryptedData: string;
                    versionVector: string;
                    version?: number;
                } | null>;
            };
            getRecoverySnapshot?: {
                query: (input: {
                    vaultId: string;
                    index: number;
                    maxVersionVector?: string;
                }) => Promise<{
                    encryptedData: string;
                    versionVector: string;
                } | null>;
            };
            getUpdates: {
                query: (input: {
                    vaultId: string;
                    versionVector: string;
                    hasUnpushed: boolean;
                }) => Promise<
                    OperationPage | { type: "use_snapshot"; snapshotVersionVector: string }
                >;
            };
            pushUpdates: {
                mutate: (input: {
                    vaultId: string;
                    keyVersion: number;
                    ops: OutgoingOperation[];
                }) => Promise<{ insertedIds: string[] }>;
            };
            pushSnapshot: {
                mutate: (input: {
                    vaultId: string;
                    keyVersion: number;
                    encryptedData: string;
                    versionVector: string;
                }) => Promise<{ success: boolean }>;
            };
        };
    };
    /** Called when remote updates are applied */
    onRemoteUpdate?: () => void;
    /** Called when sync state changes */
    onSyncStateChange?: (state: SyncState) => void;
    /** Called on sync error */
    onError?: (error: Error) => void;
}

/**
 * Sync state.
 */
export type SyncState = "idle" | "syncing" | "saving" | "error";

interface PendingLocalUpdate {
    readonly typingGroup?: string;
    readonly id: string;
    readonly update: Uint8Array;
    attemptQueued: boolean;
    failure?: Error;
}

interface EnqueuedLocalUpdate {
    readonly id: string;
    readonly persistence: Promise<void>;
}

/**
 * Manages synchronization of a Loro document with the server.
 */
export class SyncManager {
    private vaultId: string;
    private vaultKey: Uint8Array;
    private readonly keyVersion: number;
    private readonly previousKeys: readonly Uint8Array[];
    private readonly onKeyVersionConflict?: () => void;
    private doc: LoroDoc;

    /** Initial recovery may require a new document when the original history is shallow. */
    get document(): LoroDoc {
        return this.doc;
    }

    private trpc: SyncManagerOptions["trpc"];
    private realtime: VaultRealtimeSync | null = null;
    private onRemoteUpdate: (() => void) | undefined;
    private onSyncStateChange: ((state: SyncState) => void) | undefined;
    private onError: ((error: Error) => void) | undefined;
    /**
     * Last known state of the durable IndexedDB op queue.
     *
     * `beforeunload` cannot await the probe, so this cached value is what the synchronous handler
     * reads. It is refreshed by every path that already learns about durable state.
     */
    private durableUnpushedOps = false;
    private snapshotVersion = 0;
    private isSyncing = false;
    private isInitialized = false;
    private disconnectRequested = false;
    private cancelRemoteRead?: () => void;
    private autoSyncEnabled = true;
    private unsubscribeLocalUpdates: (() => void) | null = null;
    private throttledServerSync: ReturnType<typeof throttle> | null = null;
    private visibilityHandler: (() => void) | null = null;
    private onlineHandler: (() => void) | null = null;
    private beforeUnloadHandler: ((e: BeforeUnloadEvent) => void) | null = null;
    private localPersistenceAvailable = true;
    private typingGroup?: string;
    private inTypingUpdate = false;
    private immediateFlush?: Promise<void>;
    private memoryOps = new Map<string, OutgoingOperation>();
    private localPersistenceWorkQueue: Promise<void> = Promise.resolve();
    private pendingLocalUpdates = new Map<string, PendingLocalUpdate>();
    private pendingRemoteCompletionIds = new Set<string>();
    private remoteStagingDoc: LoroDoc | null = null;
    private unresolvedOps = new Set<string>();
    private remoteOperationQueue: Promise<void> = Promise.resolve();
    private pushRequestedWhileSyncing = false;
    private syncState: SyncState = "idle";
    private writeState: SyncState = "idle";
    private readState: Exclude<SyncState, "saving"> = "idle";

    constructor(options: SyncManagerOptions) {
        this.vaultId = options.vaultId;
        this.vaultKey = options.vaultKey;
        this.keyVersion = options.keyVersion ?? 1;
        this.previousKeys = options.previousKeys ?? [];
        if (this.previousKeys.length + 1 !== this.keyVersion)
            throw new Error("Incomplete vault key history");
        this.onKeyVersionConflict = options.onKeyVersionConflict;
        this.doc = options.doc;
        this.trpc = options.trpc;
        this.onRemoteUpdate = options.onRemoteUpdate;
        this.onSyncStateChange = options.onSyncStateChange;
        this.onError = options.onError;

        // Create throttled server sync
        this.throttledServerSync = throttle(
            () => {
                void this.pushAfterLocalPersistence();
            },
            SERVER_SYNC_THROTTLE_MS,
            {
                leading: false,
                trailing: true
            }
        );
    }

    /**
     * Initialize the sync manager.
     * Loads initial state from IndexedDB/server and subscribes to updates.
     */
    async initialize(): Promise<void> {
        if (this.isInitialized || this.disconnectRequested) {
            return;
        }

        this.setReadState("syncing");

        try {
            // Install the void callback bridge before hydration so any system repair produced while
            // applying initial remote data is captured by the awaitable persistence queue.
            this.setupAutoSync();

            // Load initial state (IndexedDB first, then server)
            const hasSnapshot = await this.loadInitialState();
            if (this.disconnectRequested) return;

            if (hasSnapshot) {
                // The document and pending local edits are usable before network catch-up.
                this.setupBrowserHandlers();
                this.isInitialized = true;
                void this.startReplication(true).catch((error) => {
                    if (this.disconnectRequested) return;
                    this.setReadState("error");
                    this.onError?.(error instanceof Error ? error : new Error("Catch-up failed"));
                });
                return;
            }

            await this.startReplication(false);
            if (this.disconnectRequested) return;
            this.setupBrowserHandlers();
            this.isInitialized = true;
        } catch (error) {
            if (this.disconnectRequested) return;
            this.unsubscribeLocalUpdates?.();
            this.unsubscribeLocalUpdates = null;
            this.setReadState("error");
            this.onError?.(error instanceof Error ? error : new Error(String(error)));
            throw error;
        }
    }

    private async startReplication(hasSnapshot: boolean): Promise<void> {
        const realtime = createVaultRealtimeSync(this.vaultId, "sync");
        this.realtime = realtime;
        try {
            await realtime.subscribe({
                onUpdate: (update) =>
                    this.enqueueRemoteOperation(() =>
                        this.applyRemoteUpdates([update], "realtime")
                    ),
                onReconnect: () => this.enqueueRemoteOperation(() => this.catchUpFromServer())
            });
        } catch (error) {
            this.checkAuthorization(error);
            throw error;
        }
        if (this.disconnectRequested) return;

        // Pull after joining to close the window between the snapshot and replication readiness.
        await this.enqueueRemoteOperation(() => this.catchUpFromServer(hasSnapshot));
        if (hasSnapshot && !this.disconnectRequested && this.durableUnpushedOps) {
            await this.pushAfterLocalPersistence();
        }
    }

    /**
     * Set up automatic sync on document changes.
     * Uses subscribeLocalUpdates which fires after each loro-mirror commit.
     */
    private setupAutoSync(): void {
        // Subscribe to local updates from the document
        this.unsubscribeLocalUpdates = this.doc.subscribeLocalUpdates((update: Uint8Array) => {
            if (!this.autoSyncEnabled) return;
            const { persistence } = this.enqueueLocalUpdatePersistence(update);
            void persistence.catch(() => undefined);
        });
    }

    /** Mark synchronous typing commits without changing the document or its undo history. */
    runTypingUpdate(edit: () => void): void {
        const previous = this.inTypingUpdate;
        this.inTypingUpdate = true;
        try {
            edit();
        } finally {
            this.inTypingUpdate = previous;
        }
    }

    /** End a field's run and flush after encryption, even if blur preceded the throttle. */
    flushPendingUpdates(): void {
        this.typingGroup = undefined;
        const queue = this.localPersistenceWorkQueue;
        if (this.disconnectRequested || !this.hasPendingWorkSync() || this.immediateFlush === queue)
            return;
        this.immediateFlush = queue;
        this.throttledServerSync?.cancel();
        void this.pushAfterLocalPersistence(queue).finally(() => {
            if (this.immediateFlush === queue) this.immediateFlush = undefined;
        });
    }

    /** Serialize encryption and crash-safe queue append behind an explicit awaitable barrier. */
    private enqueueLocalUpdatePersistence(update: Uint8Array): EnqueuedLocalUpdate {
        this.typingGroup = this.inTypingUpdate
            ? (this.typingGroup ?? crypto.randomUUID())
            : undefined;
        const pending: PendingLocalUpdate = {
            typingGroup: this.typingGroup,
            id: crypto.randomUUID(),
            update: update.slice(),
            attemptQueued: false
        };
        this.pendingLocalUpdates.set(pending.id, pending);
        return { id: pending.id, persistence: this.scheduleLocalPersistenceAttempt(pending) };
    }

    /** Keep serial work moving while retaining failed raw updates as explicit unacknowledged work. */
    private scheduleLocalPersistenceAttempt(pending: PendingLocalUpdate): Promise<void> {
        if (pending.attemptQueued) return this.localPersistenceWorkQueue;
        pending.attemptQueued = true;

        const attempt = this.localPersistenceWorkQueue.then(async () => {
            try {
                const ranges = operationRanges(pending.update);
                const encryptedData = await this.encryptUpdate(pending.update);
                if (this.localPersistenceAvailable) {
                    try {
                        await appendOp(
                            {
                                id: pending.id,
                                typing_group: pending.typingGroup,
                                vault_id: this.vaultId,
                                encrypted_data: encryptedData,
                                key_version: this.keyVersion,
                                ranges,
                                pushed: false
                            },
                            () => recoveryCeiling(this.doc, pending.update)
                        );
                        // A durable unpushed op now exists; `beforeunload` must see it without
                        // re-probing IndexedDB.
                        this.durableUnpushedOps = true;
                    } catch (error) {
                        this.disableLocalPersistence(error);
                    }
                }

                if (!this.localPersistenceAvailable) {
                    this.memoryOps.set(pending.id, {
                        id: pending.id,
                        encryptedData,
                        ranges
                    });
                }

                this.pendingLocalUpdates.delete(pending.id);
                pending.failure = undefined;
                if (this.pendingLocalUpdates.size === 0) {
                    this.setSyncState("saving");
                    this.throttledServerSync?.();
                } else {
                    this.setSyncState("error");
                }
            } catch (error) {
                const failure = error instanceof Error ? error : new Error(String(error));
                pending.failure = failure;
                this.setSyncState("error");
                console.error("Failed to save local update");
                this.onError?.(failure);
                throw failure;
            } finally {
                pending.attemptQueued = false;
            }
        });
        this.localPersistenceWorkQueue = attempt.catch(() => undefined);
        return attempt;
    }

    /** Wait until every local update observed so far is encrypted and queued for retry-safe sync. */
    async awaitLocalPersistence(): Promise<void> {
        await this.localPersistenceWorkQueue;
        const failed = [...this.pendingLocalUpdates.values()].find(
            (pending) => pending.failure != null
        );
        if (failed?.failure) throw failed.failure;
        if (this.pendingLocalUpdates.size > 0) {
            throw new Error("Local updates remain unacknowledged by encrypted persistence");
        }
    }

    /** Disconnect only once every local edit is durable, even with IndexedDB unavailable. */
    async awaitDurableEdits(): Promise<void> {
        await this.awaitLocalPersistence();
        if (this.memoryOps.size > 0) throw new Error("Unsynced edits are still in memory");
    }

    /** Retry failed local encryption and, when IndexedDB is blocked, server delivery. */
    async retryDurableEdits(): Promise<void> {
        await this.retryPendingLocalUpdates();
        if (this.memoryOps.size > 0) await this.pushToServer();
        // Rotation can invalidate the server session while IndexedDB is temporarily blocked.
        // A retry may now persist locally for the next authenticated manager to re-encrypt.
        const retry = [...this.memoryOps.values()];
        const ceiling = retry.length ? await this.readRecoveryCeiling(retry[0]) : undefined;
        for (const op of retry) {
            await appendOp(
                {
                    vault_id: this.vaultId,
                    id: op.id,
                    encrypted_data: op.encryptedData,
                    ranges: op.ranges,
                    key_version: this.keyVersion
                },
                op === retry[0] ? () => ceiling : undefined
            );
            this.memoryOps.delete(op.id);
            this.durableUnpushedOps = true;
            this.localPersistenceAvailable = true;
        }
        await this.awaitDurableEdits();
    }

    private checkAuthorization(error: unknown): void {
        if (this.disconnectRequested || !(error instanceof Error) || !("data" in error)) return;
        const data = error.data;
        if (
            data &&
            typeof data === "object" &&
            "code" in data &&
            (data.code === "CONFLICT" || data.code === "FORBIDDEN" || data.code === "UNAUTHORIZED")
        ) {
            this.onKeyVersionConflict?.();
        }
    }

    /** Retry every failed raw update with its original id, then require a fully acknowledged queue. */
    private async retryPendingLocalUpdates(): Promise<void> {
        const attempts = [...this.pendingLocalUpdates.values()].map((pending) =>
            this.scheduleLocalPersistenceAttempt(pending)
        );
        await Promise.allSettled(attempts);
        await this.awaitLocalPersistence();
    }

    private async pushAfterLocalPersistence(flushQueue?: Promise<void>): Promise<void> {
        try {
            await this.awaitLocalPersistence();
        } catch {
            return;
        }
        if (flushQueue === this.localPersistenceWorkQueue) this.throttledServerSync?.cancel();
        await this.pushToServer();
    }

    private async retryLocalPersistenceAndPush(): Promise<void> {
        try {
            await this.retryPendingLocalUpdates();
        } catch {
            return;
        }
        this.throttledServerSync?.cancel();
        await this.pushToServer();
    }

    /**
     * Set up browser handlers for visibility change and beforeunload.
     */
    private setupBrowserHandlers(): void {
        if (typeof window === "undefined") return;

        // Flush on visibility change (user switches tabs)
        this.visibilityHandler = () => {
            if (document.visibilityState === "hidden") {
                this.throttledServerSync?.flush();
                return;
            }
            void this.enqueueRemoteOperation(() => this.catchUpFromServer());
        };
        document.addEventListener("visibilitychange", this.visibilityHandler);

        // A failed throttled request has no trailing invocation left. Browser reconnection is the
        // durable signal to retry immediately without requiring another mutation or focus change.
        this.onlineHandler = () => {
            if (this.disconnectRequested) return;
            this.throttledServerSync?.cancel();
            void this.retryLocalPersistenceAndPush();
            // A revoked socket may never rejoin. Also check the read grant on a
            // quiet device that has no queued writes to expose a stale session.
            void this.enqueueRemoteOperation(() => this.catchUpFromServer());
        };
        window.addEventListener("online", this.onlineHandler);

        // Warn on beforeunload if there are unpushed changes.
        //
        // `beforeunload` is strictly synchronous per the HTML spec: awaiting anything here yields
        // to a microtask that runs *after* the event has been dispatched, so preventDefault() and
        // returnValue would arrive too late to raise the dialog. The handler therefore reads only
        // state the manager already holds in memory, plus a boolean the IndexedDB probe refreshes
        // off the event path.
        this.beforeUnloadHandler = (e: BeforeUnloadEvent) => {
            void this.refreshDurableUnpushedFlag();
            if (!this.hasPendingWorkSync()) return;

            // Attempt to flush
            this.throttledServerSync?.flush();
            // Show browser warning
            e.preventDefault();
            e.returnValue = "You have unsaved changes.";
        };
        window.addEventListener("beforeunload", this.beforeUnloadHandler);

        // Seed the cached flag so a reload immediately after startup still sees durable ops that
        // were queued by a previous session.
        void this.refreshDurableUnpushedFlag();
    }

    /** Synchronously readable view of unpushed work, safe to call from `beforeunload`. */
    private hasPendingWorkSync(): boolean {
        return (
            this.pendingLocalUpdates.size > 0 || this.memoryOps.size > 0 || this.durableUnpushedOps
        );
    }

    /** Refresh the cached durable-queue flag. Never called from inside a synchronous event. */
    private async refreshDurableUnpushedFlag(): Promise<boolean> {
        if (!this.localPersistenceAvailable) {
            this.durableUnpushedOps = false;
            return false;
        }
        try {
            this.durableUnpushedOps = await hasUnpushedOps(this.vaultId);
        } catch (error) {
            this.disableLocalPersistence(error);
            this.durableUnpushedOps = false;
        }
        return this.durableUnpushedOps;
    }

    /**
     * Encrypt a CRDT update using the vault key.
     */
    private async encryptUpdate(update: Uint8Array): Promise<string> {
        const { encryptForStorage } = await import("@/lib/crypto/encryption");
        const encrypted = await encryptForStorage(update, this.vaultKey);
        return encodeBytesAsBase64(encrypted);
    }

    /**
     * Get the current version vector as a base64 string.
     */
    private getVersionVectorString(): string {
        const versionBytes = getVersionEncoded(this.doc);
        return encodeBytesAsBase64(versionBytes);
    }

    /**
     * Load initial state from IndexedDB and/or server.
     */
    private async loadInitialState(): Promise<boolean> {
        // IndexedDB is an optional cache, while the server is authoritative. Start the local read
        // immediately, but do not let a request silently queued behind another tab hold the loading
        // screen open. A healthy local cache gets a short head start below; only then do we request
        // the server snapshot so normal startup does not download it unnecessarily.
        const localStatePromise = Promise.all([
            loadLocalSnapshot(this.vaultId),
            getUnpushedOps(this.vaultId)
        ]).then(
            ([snapshot, unpushed]) => ({
                ok: true as const,
                snapshot,
                unpushed
            }),
            (error: unknown) => ({ ok: false as const, error })
        );

        let localSnapshot: Awaited<ReturnType<typeof loadLocalSnapshot>> = undefined;
        let localUnpushed: Awaited<ReturnType<typeof getUnpushedOps>> = [];
        type ServerSnapshot = Awaited<
            ReturnType<NonNullable<SyncManagerOptions["trpc"]>["sync"]["getSnapshot"]["query"]>
        >;
        type ServerSnapshotResult =
            | { ok: true; snapshot: ServerSnapshot }
            | { ok: false; error: unknown };

        let prefetchedServerSnapshot: ServerSnapshot | undefined;
        let prefetchedServerSnapshotPromise: Promise<ServerSnapshotResult> | undefined;
        let needsRecovery = false;

        if (!this.trpc) {
            const localState = await localStatePromise;
            if (localState.ok) {
                localSnapshot = localState.snapshot;
                localUnpushed = localState.unpushed;
            } else {
                this.disableLocalPersistence(localState.error);
            }
        } else {
            const trpc = this.trpc;
            const startServerSnapshot = () => {
                prefetchedServerSnapshotPromise ??= trpc.sync.getSnapshot
                    .query({
                        vaultId: this.vaultId
                    })
                    .then(
                        (snapshot) => ({ ok: true as const, snapshot }),
                        (error: unknown) => ({ ok: false as const, error })
                    );
                return prefetchedServerSnapshotPromise;
            };

            const localStateOrGrace = await Promise.race([
                localStatePromise.then((result) => ({ source: "local" as const, result })),
                new Promise<{ source: "grace" }>((resolve) =>
                    window.setTimeout(() => resolve({ source: "grace" }), LOCAL_CACHE_GRACE_MS)
                )
            ]);

            if (localStateOrGrace.source === "local") {
                if (localStateOrGrace.result.ok) {
                    localSnapshot = localStateOrGrace.result.snapshot;
                    localUnpushed = localStateOrGrace.result.unpushed;
                } else {
                    this.disableLocalPersistence(localStateOrGrace.result.error);
                    const serverSnapshot = await startServerSnapshot();
                    if (serverSnapshot.ok) prefetchedServerSnapshot = serverSnapshot.snapshot;
                }
            } else {
                // The grace period elapsed. Race the still-pending cache read against the server;
                // this preserves offline startup if the network fails while bounding online load.
                const firstResult = await Promise.race([
                    localStatePromise.then((result) => ({ source: "local" as const, result })),
                    startServerSnapshot().then((result) => ({
                        source: "server" as const,
                        result
                    }))
                ]);

                if (firstResult.source === "local") {
                    if (firstResult.result.ok) {
                        localSnapshot = firstResult.result.snapshot;
                        localUnpushed = firstResult.result.unpushed;
                    } else {
                        this.disableLocalPersistence(firstResult.result.error);
                        const serverSnapshot = await startServerSnapshot();
                        if (serverSnapshot.ok) prefetchedServerSnapshot = serverSnapshot.snapshot;
                    }
                } else if (firstResult.result.ok) {
                    prefetchedServerSnapshot = firstResult.result.snapshot;
                    this.disableLocalPersistence(
                        new Error("Local vault cache did not open before server data was available")
                    );
                } else {
                    const localState = await localStatePromise;
                    if (localState.ok) {
                        localSnapshot = localState.snapshot;
                        localUnpushed = localState.unpushed;
                    } else {
                        this.disableLocalPersistence(localState.error);
                    }
                }
            }

            if (localSnapshot) {
                try {
                    await this.applySnapshot(localSnapshot.encrypted_data);
                } catch {
                    // A damaged device cache must not prevent an intact legacy snapshot loading.
                    localSnapshot = undefined;
                    needsRecovery = true;
                }
            }
            if (!localSnapshot && (needsRecovery || localUnpushed.length > 0)) {
                const bootstrap = await startServerSnapshot();
                if (bootstrap.ok) prefetchedServerSnapshot = bootstrap.snapshot;
                needsRecovery = true;
            }
        }

        const pending = localUnpushed
            .sort((a, b) => a.created_at - b.created_at)
            .map((op) => ({
                encryptedData: op.encrypted_data,
                queuedCeiling: op.recovery_ceiling
            }));
        this.durableUnpushedOps = pending.length > 0;
        if (!this.trpc && localSnapshot) await this.applySnapshot(localSnapshot.encrypted_data);

        try {
            if (!localSnapshot && prefetchedServerSnapshot) {
                needsRecovery = !(await this.restoreServerSnapshot(prefetchedServerSnapshot));
            }
            if (needsRecovery) {
                await this.reconstruct(pending);
                return true;
            }
            if (pending.length) {
                this.autoSyncEnabled = false;
                try {
                    await this.importUpdates(this.doc, pending);
                } catch (error) {
                    if (!(error instanceof TrimmedHistory)) throw error;
                    await this.reconstruct(pending, undefined, error.affectedUpdate);
                } finally {
                    this.autoSyncEnabled = true;
                }
            }
            if (!this.trpc) return false;
            if (localSnapshot || prefetchedServerSnapshot) return true;

            const versionVector = this.getVersionVectorString();
            const response = await this.trpc.sync.getUpdates.query({
                vaultId: this.vaultId,
                versionVector,
                hasUnpushed: false
            });
            if (response.type === "use_snapshot") {
                const snapshot = await this.trpc.sync.getSnapshot.query({ vaultId: this.vaultId });
                if (!snapshot || !(await this.restoreServerSnapshot(snapshot))) {
                    await this.reconstruct([]);
                }
                return true;
            }
            if (versionVector === "AA==") {
                await this.reconstruct([], response);
                return true;
            }
            await this.applyRemoteUpdates(response.ops, "pull");
            return false;
        } catch (error) {
            this.checkAuthorization(error);
            throw error;
        }
    }

    private async restoreServerSnapshot(snapshot: {
        encryptedData: string;
        versionVector: string;
    }): Promise<boolean> {
        try {
            await this.applySnapshot(snapshot.encryptedData);
        } catch {
            return false;
        }
        await this.cacheSnapshot(snapshot.encryptedData, snapshot.versionVector);
        return true;
    }

    private async cacheSnapshot(encryptedData: string, versionVector: string): Promise<void> {
        if (!this.localPersistenceAvailable || this.disconnectRequested) return;
        try {
            await saveLocalSnapshot({
                vault_id: this.vaultId,
                encrypted_data: encryptedData,
                version_vector: versionVector
            });
        } catch (error) {
            this.disableLocalPersistence(error);
        }
    }

    /** Reconstruct off-screen. Never expose an incomplete lineage to the subscribed document. */
    private async reconstruct(
        pending: readonly RecoveryUpdate[],
        complete?: OperationPage,
        affectedUpdate?: string
    ): Promise<void> {
        if (!this.trpc) throw new UnreadableVaultData("A complete vault history is unavailable");
        await this.awaitDurableEdits();
        if (this.disconnectRequested) return;
        const history = this.trpc.sync.getRecoverySnapshot;
        if (history) {
            const affected = affectedUpdate
                ? (pending.find((op) => op.encryptedData === affectedUpdate) ?? {
                      encryptedData: affectedUpdate
                  })
                : pending[0];
            const bound = affected && (await this.readRecoveryCeiling(affected));
            // The server ranks matching snapshots first, then includes the remaining candidates.
            const ranking = bound ? { maxVersionVector: bound } : {};
            for (let index = 0; index < PRIOR_SNAPSHOT_COUNT; index++) {
                if (this.disconnectRequested) return;
                const snapshot = await this.readUntilDisconnect(
                    history.query({ vaultId: this.vaultId, index, ...ranking })
                );
                if (this.disconnectRequested) return;
                if (!snapshot) break;
                const candidate = await this.recoverySnapshot(snapshot.encryptedData);
                if (!candidate) continue;
                try {
                    if (this.disconnectRequested) return;
                    // Only authenticated, imported bytes establish which operations are missing.
                    const missing = await this.readUntilDisconnect(
                        this.trpc.sync.getUpdates.query({
                            vaultId: this.vaultId,
                            versionVector: encodeBytesAsBase64(getVersionEncoded(candidate)),
                            hasUnpushed: true
                        })
                    );
                    if (this.disconnectRequested) return;
                    if (missing?.type !== "ops") continue;
                    try {
                        await this.mergeRecoveryUpdates(candidate, missing, pending);
                    } catch {
                        // A shallower root may lack dependencies of a concurrent offline edit.
                        if (this.disconnectRequested) return;
                        continue;
                    }
                    await this.installRecovery(candidate);
                    return;
                } finally {
                    if (this.doc !== candidate) candidate.free();
                }
            }
        }

        if (this.disconnectRequested) return;
        const log =
            complete ??
            (await this.readUntilDisconnect(
                this.trpc.sync.getUpdates.query({
                    vaultId: this.vaultId,
                    versionVector: "AA==",
                    hasUnpushed: true
                })
            ));
        if (this.disconnectRequested) return;
        if (log?.type !== "ops" || !log.hasGenesis || !log.ops.length) {
            throw new UnreadableVaultData("A complete vault history is unavailable");
        }
        const restored = new LoroDoc();
        try {
            await this.mergeRecoveryUpdates(restored, log, pending);
            if (restored.isShallow()) throw new UnreadableVaultData("Incomplete vault history");
            await this.installRecovery(restored);
        } finally {
            if (this.doc !== restored) restored.free();
        }
    }

    private async readRecoveryCeiling(op: RecoveryUpdate): Promise<string | undefined> {
        try {
            const bytes = await this.readWithHistory((key) => decryptUpdate(op, key));
            try {
                return recoveryCeiling(this.doc, bytes, op.queuedCeiling);
            } finally {
                bytes.fill(0);
            }
        } catch {
            // This optional lookup hint never replaces authenticated merge checks.
            return undefined;
        }
    }

    private async recoverySnapshot(encryptedData: string): Promise<LoroDoc | null> {
        const candidate = new LoroDoc();
        try {
            const bytes = await this.readWithHistory((key) =>
                decryptUpdate({ encryptedData }, key)
            );
            try {
                const { mode } = decodeImportBlobMeta(bytes, true);
                if (mode !== "snapshot" && mode !== "shallow-snapshot")
                    throw new UnreadableVaultData("Expected a snapshot");
                const imported = candidate.import(bytes);
                if (imported.pending?.size || !candidate.version().length())
                    throw new UnreadableVaultData("Incomplete snapshot");
                return candidate;
            } finally {
                bytes.fill(0);
            }
        } catch {
            candidate.free();
            return null;
        }
    }

    private async mergeRecoveryUpdates(
        restored: LoroDoc,
        page: OperationPage,
        pending: readonly { encryptedData: string }[]
    ): Promise<void> {
        const unresolved = new Set(this.unresolvedOps);
        await this.importUpdates(restored, [...page.ops, ...pending], unresolved);
        if (this.disconnectRequested) return;
        if (!restored.version().length() || unresolved.size) {
            throw new UnreadableVaultData("Incomplete vault history");
        }
        // Merge edits committed in flight only when the candidate covers the live shallow root.
        const coverage = restored.version().compare(this.doc.shallowSinceVV());
        if (coverage == null || coverage < 0)
            throw new UnreadableVaultData("Incomplete vault history");
        const changes = this.doc.export({ mode: "update", from: restored.version() });
        const merged = restored.import(changes);
        const comparison = restored.version().compare(this.doc.version());
        if (merged.pending?.size || comparison == null || comparison < 0) {
            throw new UnreadableVaultData("Missing local dependencies");
        }
    }

    private async installRecovery(restored: LoroDoc): Promise<void> {
        if (this.disconnectRequested) return;
        await this.awaitDurableEdits();
        if (this.disconnectRequested) return;
        const snapshot = await createEncryptedShallowSnapshot(
            restored,
            this.vaultKey,
            this.snapshotVersion
        );
        if (this.disconnectRequested) return;
        const finalCoverage = restored.version().compare(this.doc.version());
        if (
            this.pendingLocalUpdates.size ||
            this.memoryOps.size ||
            finalCoverage == null ||
            finalCoverage < 0
        ) {
            throw new UnreadableVaultData("Vault changed during recovery");
        }
        if (this.isInitialized) {
            await this.cacheSnapshot(snapshot.encryptedData, snapshot.metadata.versionVector);
            this.setReadState("error");
            throw new TrimmedHistory("Reload required for recovered vault");
        }
        this.unsubscribeLocalUpdates?.();
        this.remoteStagingDoc?.free();
        this.remoteStagingDoc = null;
        this.unresolvedOps.clear();
        this.doc = restored;
        this.setupAutoSync();
        await this.cacheSnapshot(snapshot.encryptedData, snapshot.metadata.versionVector);
    }

    /** Existing snapshots and immutable ops predate key-version metadata. */
    private async readWithHistory<T>(read: (key: Uint8Array) => Promise<T>): Promise<T> {
        for (const key of [this.vaultKey, ...this.previousKeys]) {
            try {
                return await read(key);
            } catch (error) {
                if (!(error instanceof Error) || !error.message.startsWith("Decryption failed"))
                    throw error;
            }
        }
        throw new UnreadableVaultData("Vault data could not be authenticated");
    }

    private async migratePendingOps(ops: LocalUpdate[]): Promise<LocalUpdate[]> {
        const current: LocalUpdate[] = [];
        for (const op of ops) {
            const version = op.key_version ?? 1;
            if (version === this.keyVersion) {
                current.push(op);
                continue;
            }
            const oldKey = this.previousKeys[this.keyVersion - version - 1];
            if (!oldKey) {
                this.onKeyVersionConflict?.();
                throw new Error("Vault key changed on another device");
            }
            const plaintext = await decryptUpdate({ encryptedData: op.encrypted_data }, oldKey);
            try {
                const replacement = await replacePendingCiphertext(
                    op,
                    await this.encryptUpdate(plaintext),
                    this.keyVersion
                );
                if (replacement) current.push(replacement);
            } finally {
                plaintext.fill(0);
            }
        }
        return current;
    }

    /** Apply an encrypted snapshot to the document. */
    private async applySnapshot(encryptedData: string): Promise<void> {
        const decryptedDoc = await this.readWithHistory((key) =>
            loadEncryptedSnapshot(
                {
                    encryptedData,
                    metadata: { version: 0, versionVector: "", createdAt: 0 }
                },
                key
            )
        );
        if (this.disconnectRequested) return;
        const snapshotBytes = decryptedDoc.export({ mode: "snapshot" });
        // Keep capturing local edits while asynchronous decryption is in progress.
        this.autoSyncEnabled = false;
        try {
            this.doc.import(snapshotBytes);
            this.remoteStagingDoc?.free();
            this.remoteStagingDoc = null;
        } finally {
            this.autoSyncEnabled = true;
        }
    }

    /** Reuse one detached document so a stream of remote operations is not cloned quadratically. */
    private getRemoteStagingDoc(): LoroDoc {
        if (!this.remoteStagingDoc) {
            this.remoteStagingDoc = this.doc.fork();
            return this.remoteStagingDoc;
        }

        const localUpdates = this.doc.export({
            mode: "update",
            from: this.remoteStagingDoc.oplogVersion()
        });
        this.remoteStagingDoc.import(localUpdates);
        return this.remoteStagingDoc;
    }

    /** A fork excludes pending changes. Re-stage their ciphertext until dependencies resolve. */
    private async importUpdates(
        target: LoroDoc,
        updates: readonly { encryptedData: string }[],
        unresolved = this.unresolvedOps
    ): Promise<void> {
        const batch = [...new Set([...updates.map((op) => op.encryptedData), ...unresolved])];
        const decrypted: Uint8Array[] = [];
        try {
            for (const encryptedData of batch) {
                decrypted.push(
                    await this.readWithHistory((key) => decryptUpdate({ encryptedData }, key))
                );
                if (this.disconnectRequested) return;
            }
            const result = target.importBatchDetailed(decrypted);
            if (target.isShallow()) {
                const trimmed = result.blobs.findIndex(
                    (blob) =>
                        blob.type === "failed" &&
                        blob.error.includes("Required history was trimmed")
                );
                if (trimmed >= 0)
                    throw new TrimmedHistory("Required history was trimmed", batch[trimmed]);
            }
            if (result.blobs.some((blob) => blob.type !== "imported")) {
                throw new UnreadableVaultData("Failed to import encrypted updates");
            }
            unresolved.clear();
            if (result.status.pending?.size) {
                result.blobs.forEach((blob, index) => {
                    if (blob.type === "imported" && blob.status.pending?.size) {
                        unresolved.add(batch[index]);
                    }
                });
            }
        } finally {
            for (const update of decrypted) update.fill(0);
        }
    }

    /** Publish a pull as one canonical change so observers never act on partial history. */
    private async applyRemoteUpdates(
        updates: readonly { encryptedData: string }[],
        source: "pull" | "realtime"
    ): Promise<void> {
        if (this.disconnectRequested || !updates.length) return;
        try {
            // Merge and repair away from the subscribed application document. The single exported
            // delta below is therefore legal at the only live Mirror notification boundary.
            const staged = this.getRemoteStagingDoc();
            await this.importUpdates(staged, updates);
            if (this.disconnectRequested) return;
            // Include edits made while decrypting before computing derived alias repairs.
            this.getRemoteStagingDoc();
            const liveVersion = this.doc.version();
            let repairUpdate: Uint8Array | undefined;
            const remoteVersion = staged.version();
            if (hasAliasInvariantChange(this.doc, staged) && repairHydratedVaultDocument(staged)) {
                repairUpdate = staged.export({ mode: "update", from: remoteVersion });
            }
            const canonicalUpdate = staged.export({ mode: "update", from: liveVersion });

            this.autoSyncEnabled = false;
            try {
                this.doc.import(canonicalUpdate);
            } finally {
                this.autoSyncEnabled = true;
            }

            this.publishState();
            if (repairUpdate) {
                const repairPersistence = this.enqueueLocalUpdatePersistence(repairUpdate);
                this.pendingRemoteCompletionIds.add(repairPersistence.id);
                await repairPersistence.persistence;
                this.throttledServerSync?.cancel();
                await this.pushToServer();
            } else {
                this.onRemoteUpdate?.();
            }
        } catch (error) {
            this.autoSyncEnabled = true;
            this.remoteStagingDoc?.free();
            this.remoteStagingDoc = null;
            if (error instanceof TrimmedHistory) {
                const pending = this.localPersistenceAvailable
                    ? await getUnpushedOps(this.vaultId)
                    : [];
                await this.reconstruct(
                    [
                        ...updates,
                        ...pending.map((op) => ({
                            encryptedData: op.encrypted_data,
                            queuedCeiling: op.recovery_ceiling
                        }))
                    ],
                    undefined,
                    error.affectedUpdate
                );
                return;
            }
            if (error instanceof UnreadableVaultData) {
                if (!this.isInitialized) throw error;
                this.onKeyVersionConflict?.();
            }
            // Realtime can recover on a later pull. A failed pull must never report Saved.
            if (source === "pull") throw new UnreadableVaultData("Cannot apply pulled operation");
            console.error("Failed to apply remote update");
            this.onError?.(error instanceof Error ? error : new Error(String(error)));
        }
    }

    /** Serialize replicated payloads and catch-up pulls so reconnects cannot reorder imports. */
    private enqueueRemoteOperation(operation: () => Promise<void>): Promise<void> {
        const queued = this.remoteOperationQueue
            .catch(() => undefined)
            .then(async () => {
                if (!this.disconnectRequested) await operation();
            });
        void queued.catch((error) => this.checkAuthorization(error));
        this.remoteOperationQueue = queued;
        return queued;
    }

    /** Pull the durable source after joins/foregrounding because Realtime delivery is best effort. */
    private async catchUpFromServer(hasSnapshot = false): Promise<void> {
        if (this.disconnectRequested) return;
        this.setReadState("syncing");
        try {
            await this.pullMissingOps(hasSnapshot);
            this.setReadState("idle");
        } catch (error) {
            this.setReadState("error");
            throw error;
        }
    }

    /** The serialized pull may be waiting on an offline transport when the vault locks. */
    private async readUntilDisconnect<T>(read: Promise<T>): Promise<T | undefined> {
        const cancelled = new Promise<undefined>((resolve) => {
            this.cancelRemoteRead = () => resolve(undefined);
        });
        try {
            return await Promise.race([read, cancelled]);
        } finally {
            this.cancelRemoteRead = undefined;
        }
    }

    private async pullMissingOps(hasSnapshot: boolean): Promise<void> {
        if (!this.trpc) return;
        const hasUnpushed = this.memoryOps.size > 0 || (await this.refreshDurableUnpushedFlag());
        if (this.disconnectRequested) return;
        const getUpdates = this.trpc.sync.getUpdates;
        // Derive coverage from imported bytes. Snapshot metadata can be stale. An empty
        // snapshot still encodes AA==, so use the merge-only path to avoid requesting it again.
        const request = (alreadyLoaded: boolean) => {
            const versionVector = this.getVersionVectorString();
            return getUpdates.query({
                vaultId: this.vaultId,
                versionVector,
                hasUnpushed: hasUnpushed || (alreadyLoaded && versionVector === "AA==")
            });
        };
        let response = await this.readUntilDisconnect(request(hasSnapshot));
        if (!response || this.disconnectRequested) return;
        if (response.type === "use_snapshot") {
            if (!hasUnpushed && !hasSnapshot) {
                const snapshot = await this.readUntilDisconnect(
                    this.trpc.sync.getSnapshot.query({ vaultId: this.vaultId })
                );
                if (snapshot && !this.disconnectRequested)
                    await this.applySnapshot(snapshot.encryptedData);
            }
            if (this.disconnectRequested) return;
            response = await this.readUntilDisconnect(request(true));
            if (!response || this.disconnectRequested) return;
            if (response.type !== "ops") throw new Error("Expected operations after snapshot");
        }
        await this.applyRemoteUpdates(response.ops, "pull");
    }

    private async finishUpload(): Promise<void> {
        // IndexedDB is shared. Another tab can queue an edit during this upload
        // and finish it later without triggering a local change in this tab.
        if (this.durableUnpushedOps && (await this.refreshDurableUnpushedFlag()))
            this.throttledServerSync?.();
        this.setSyncState(this.hasPendingWorkSync() ? "saving" : "idle");
    }

    /**
     * Push unpushed ops to server.
     */
    private async pushToServer(): Promise<boolean> {
        if (this.disconnectRequested || !this.trpc) {
            return false;
        }
        if (this.isSyncing) {
            this.pushRequestedWhileSyncing = true;
            return false;
        }

        this.isSyncing = true;
        this.setSyncState(this.hasPendingWorkSync() ? "saving" : "syncing");

        try {
            let localOps: Awaited<ReturnType<typeof getUnpushedOps>> = [];
            if (this.localPersistenceAvailable) {
                try {
                    localOps = await getUnpushedOps(this.vaultId);
                } catch (error) {
                    this.disableLocalPersistence(error);
                }
            }

            localOps = await this.migratePendingOps(localOps);
            localOps = await prepareTypingUploads(
                this.doc,
                this.vaultId,
                this.vaultKey,
                this.keyVersion,
                localOps
            );
            if (this.disconnectRequested) return false;
            const memoryOps = [...this.memoryOps.values()];
            const unpushedOps = [
                ...localOps.map((op) => ({
                    id: op.id,
                    encryptedData: op.encrypted_data,
                    ranges: op.ranges
                })),
                ...memoryOps
            ].filter(
                (op, index, ops) => ops.findIndex((candidate) => candidate.id === op.id) === index
            );

            if (unpushedOps.length === 0) {
                await this.finishUpload();
                return true;
            }

            this.setSyncState("saving");
            await this.trpc.sync.pushUpdates.mutate({
                keyVersion: this.keyVersion,
                vaultId: this.vaultId,
                ops: unpushedOps
            });

            // A successful idempotent request means every attempted ID is now on the server,
            // including IDs that already existed and were therefore not returned as inserted.
            const pushedIds = unpushedOps.map((op) => op.id);
            for (const id of pushedIds) this.memoryOps.delete(id);
            if (this.localPersistenceAvailable && pushedIds.length > 0) {
                try {
                    await markOpsPushed(pushedIds);
                } catch (error) {
                    this.disableLocalPersistence(error);
                }
            }

            // Check if we should create a snapshot
            if (this.localPersistenceAvailable) await this.maybeCreateSnapshot();

            await this.finishUpload();
            this.completePendingRemoteUpdates(pushedIds);
            return true;
        } catch (error) {
            this.setSyncState("error");
            this.onError?.(error instanceof Error ? error : new Error(String(error)));
            this.checkAuthorization(error);
            // Keep durable operations unpushed. A later local change or browser online event retries.
            console.error("Failed to push to server");
            return false;
        } finally {
            this.isSyncing = false;
            if (this.pushRequestedWhileSyncing && !this.disconnectRequested) {
                this.pushRequestedWhileSyncing = false;
                await this.pushToServer();
            }
        }
    }

    /** Report repaired remote completion only after its durable operation has reached the server. */
    private completePendingRemoteUpdates(pushedIds: readonly string[]): void {
        for (const id of pushedIds) {
            if (!this.pendingRemoteCompletionIds.delete(id)) continue;
            try {
                this.onRemoteUpdate?.();
            } catch (error) {
                this.onError?.(error instanceof Error ? error : new Error(String(error)));
            }
        }
    }

    /**
     * Check if we should create a snapshot and do so if thresholds exceeded.
     */
    private async maybeCreateSnapshot(): Promise<void> {
        // Never publish a partial boot state over another device's fresher snapshot.
        if (!this.trpc || this.readState !== "idle" || this.disconnectRequested) return;

        const { count, bytes } = await countOpsSinceSnapshot(this.vaultId);

        if (count >= SNAPSHOT_OP_THRESHOLD || bytes >= SNAPSHOT_BYTE_THRESHOLD) {
            await this.createAndPushSnapshot();
        }
    }

    /**
     * Create a snapshot and push to server.
     */
    private async createAndPushSnapshot(): Promise<void> {
        if (!this.trpc) return;

        try {
            this.snapshotVersion++;
            // Use shallow snapshot - smaller, contains only current state
            const encryptedSnapshot = await createEncryptedShallowSnapshot(
                this.doc,
                this.vaultKey,
                this.snapshotVersion
            );

            const versionVector = encryptedSnapshot.metadata.versionVector;

            // Push to server
            await this.trpc.sync.pushSnapshot.mutate({
                keyVersion: this.keyVersion,
                vaultId: this.vaultId,
                encryptedData: encryptedSnapshot.encryptedData,
                versionVector
            });

            // Save locally when the browser cache is available.
            if (this.localPersistenceAvailable) {
                try {
                    await saveLocalSnapshot({
                        vault_id: this.vaultId,
                        encrypted_data: encryptedSnapshot.encryptedData,
                        version_vector: versionVector
                    });
                } catch (error) {
                    this.disableLocalPersistence(error);
                }
            }

            console.log("SyncManager: Snapshot created and pushed");
        } catch (error) {
            this.checkAuthorization(error);
            this.snapshotVersion--; // Rollback
            console.error("Failed to create snapshot");
            // Don't throw - snapshots are optimization, not critical
        }
    }

    /**
     * Push local changes to the server (legacy method for compatibility).
     * @deprecated Use the automatic sync instead
     */
    async pushChanges(): Promise<void> {
        await this.awaitLocalPersistence();
        await this.pushToServer();
    }

    /**
     * Save a full snapshot to the server (legacy method for compatibility).
     * @deprecated Snapshots are now created automatically when thresholds are exceeded
     */
    async saveSnapshot(): Promise<void> {
        await this.createAndPushSnapshot();
    }

    /**
     * Force a full sync with the server.
     * Useful for recovering from sync issues.
     */
    async forceSync(): Promise<void> {
        await this.awaitLocalPersistence();
        await this.pushToServer();
        await this.enqueueRemoteOperation(() => this.catchUpFromServer());
    }

    private disableLocalPersistence(_error: unknown): void {
        if (!this.localPersistenceAvailable) return;
        this.localPersistenceAvailable = false;
        console.warn("Local vault cache unavailable. Continuing with direct server sync.");
    }

    /**
     * Check if there are unpushed changes.
     */
    async hasUnsavedChanges(): Promise<boolean> {
        if (this.pendingLocalUpdates.size > 0 || this.memoryOps.size > 0) return true;
        return hasUnpushedOps(this.vaultId);
    }

    /** Test seam: the exact synchronous view `beforeunload` uses. */
    get pendingWork(): boolean {
        return this.hasPendingWorkSync();
    }

    /**
     * Disconnect and cleanup.
     */
    async disconnect(): Promise<void> {
        this.disconnectRequested = true;
        this.cancelRemoteRead?.();

        // Cancel throttled sync
        this.throttledServerSync?.cancel();
        this.throttledServerSync = null;
        this.pushRequestedWhileSyncing = false;

        // Unsubscribe from local updates
        this.unsubscribeLocalUpdates?.();
        this.unsubscribeLocalUpdates = null;

        // Remove browser handlers
        if (typeof window !== "undefined") {
            if (this.visibilityHandler) {
                document.removeEventListener("visibilitychange", this.visibilityHandler);
                this.visibilityHandler = null;
            }
            if (this.onlineHandler) {
                window.removeEventListener("online", this.onlineHandler);
                this.onlineHandler = null;
            }
            if (this.beforeUnloadHandler) {
                window.removeEventListener("beforeunload", this.beforeUnloadHandler);
                this.beforeUnloadHandler = null;
            }
        }

        // Disconnect realtime
        await this.realtime?.unsubscribe();
        this.realtime = null;

        await Promise.all([
            this.localPersistenceWorkQueue,
            this.remoteOperationQueue.catch(() => undefined)
        ]);
        this.remoteStagingDoc?.free();
        this.remoteStagingDoc = null;
        this.unresolvedOps.clear();

        this.isInitialized = false;
        this.autoSyncEnabled = false;
    }

    /**
     * Set sync state and notify listeners.
     */
    private setSyncState(state: SyncState): void {
        this.writeState = state;
        this.publishState();
    }

    private setReadState(state: Exclude<SyncState, "saving">): void {
        this.readState = state;
        this.publishState();
    }

    private publishState(): void {
        if (this.disconnectRequested) return;
        const state =
            this.readState === "error" || (this.readState === "idle" && this.unresolvedOps.size > 0)
                ? "error"
                : this.writeState !== "idle"
                  ? this.writeState
                  : this.readState;
        if (this.syncState === state) return;
        this.syncState = state;
        this.onSyncStateChange?.(state);
    }

    /**
     * Get whether the manager is initialized.
     */
    get initialized(): boolean {
        return this.isInitialized;
    }

    /**
     * Get whether currently syncing.
     */
    get syncing(): boolean {
        return this.isSyncing;
    }

    /**
     * Get current sync state.
     */
    get state(): SyncState {
        return this.syncState;
    }
}

/**
 * Create a sync manager for a vault.
 */
export function createSyncManager(options: SyncManagerOptions): SyncManager {
    return new SyncManager(options);
}
