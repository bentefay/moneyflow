---
applyTo: "src/lib/sync/**"
---

# Sync Module Guidelines

Real-time synchronization between clients using Supabase Realtime, Loro CRDT, and IndexedDB local
caching.

## Design Decisions

### Core Principles

1. **Server is source of truth** - IndexedDB is a cache that mirrors server state
2. **All ops kept forever** - No pruning; storage is cheap, enables full audit trail and any-point
   sync
3. **Shallow snapshots for fast start** - Performance optimization only, not a compaction mechanism
4. **Encryption at rest** - Server sees encrypted blobs + unencrypted version metadata for filtering

### Updates and storage

- A Loro operation has a peer ID and counter. A Change groups operations. A binary update packages a
  range of operations and can be emitted on every local commit.
- A `LocalUpdate` is an encrypted IndexedDB record in the existing `ops` store. Persist each edit
  immediately. Group compatible typing edits for `sync.pushUpdates` every two seconds and flush on
  blur. Preserve IDs and ciphertext for retries.
- Each `vault_updates` row holds one encrypted update. The `vault_update_ranges` table indexes the
  peer IDs and counter intervals in each update. End counters are exclusive.
- Snapshots and catch-up requests carry version vectors. Use the decrypted document clock for
  selective catch-up. Keep the last five encrypted snapshots per vault.
- Consult [the sync guidelines](../../.claude/skills/sync/SKILL.md) for recovery, encryption,
  snapshots and synchronization. Preserve pending edits on disconnect, reload and rotation.

### Persistence flow

1. `subscribeLocalUpdates` emits binary updates on commit. Queue encryption and the IndexedDB write
   immediately. Use the existing trailing throttle in `SyncManager`.
2. Keep the saving indicator active until the server acknowledges the queued updates. Acknowledge
   only the IDs sent in that request. A new edit can arrive during an upload.
3. Flush on tab hide. Warn on unload when changes are pending. Retry after reconnection.
4. Use the server timestamp and UUID to page results. Compare peer counters to decide which updates
   a client needs.

## Conflict Resolution

Loro CRDT handles conflicts automatically:

- Last-Write-Wins for scalar values (same field edited by two users)
- Set union for arrays (tags added by two users = both tags present)
- No conflicts for independent edits (different fields)

## Error Handling

```typescript
syncManager.on("error", (error) => {
    if (error.code === "DISCONNECTED") {
        // Show offline indicator, continue local-only
    } else if (error.code === "DECRYPT_FAILED") {
        // Key mismatch - re-fetch wrapped key
    } else if (error.code === "PUSH_FAILED") {
        // Keep in pending queue, retry with backoff
    }
});
```

## Presence Tracking

Track which users are online and what they're viewing/editing:

```typescript
interface VaultPresence {
    ordinal: string;
    joinedAt: string;
    lastSeen: string;
    isOnline: boolean;
    focusedTransactionId?: string;
    editingField?: string;
}
```

## Testing

Test sync with simulated offline/online transitions:

```typescript
it('persists changes while offline and syncs on reconnect', async () => {
  const manager = new SyncManager({ ... });
  await manager.start();

  // Go offline
  await manager.setOffline(true);

  // Make local changes
  store.setState((s) => { s.accounts.push(newAccount); });

  // Verify in IndexedDB but not pushed
  const localOps = await getLocalOps(vaultId);
  expect(localOps.some(op => !op.pushed)).toBe(true);

  // Go online
  await manager.setOffline(false);
  await waitFor(() => manager.getSyncStatus() === 'saved');

  // Verify all pushed
  const updatedOps = await getLocalOps(vaultId);
  expect(updatedOps.every(op => op.pushed)).toBe(true);
});
```
