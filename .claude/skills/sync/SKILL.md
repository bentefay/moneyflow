---
name: sync
description:
    Real-time sync with Supabase, Loro CRDT, and IndexedDB. Use when working on files in
    src/lib/sync/.
---

# Sync Guidelines

## Core Principles

1. **Server is source of truth** - IndexedDB is a cache
2. **All ops kept forever** - no pruning, enables full audit trail
3. **Shallow snapshots for fast start** - performance only, not compaction
4. **Encryption at rest** - server sees encrypted blobs + plaintext version metadata

## Recoverable vault creation

- Export the complete initialized Loro document as an update from the empty version. Commit this
  encrypted operation, the vault and its owner atomically through create_vault_with_genesis.
  Snapshot caching happens after the commit and is optional.
- Only replay a complete log when its recorded first operation is present in the same vault. Install
  the consolidated baseline on a fresh database. Never clear data automatically.
- Reject unresolved dependencies and preserve encrypted pending edits throughout recovery. Keep
  normal synchronization selective and snapshots replaceable.

## Historical recovery

- Keep five encrypted snapshots per vault at most, including the current one and four previous
  versions. The scoped save function retains five rows in `vault_snapshots` and atomically writes
  the per-peer counters in `vault_snapshot_versions`. Both operation ranges and snapshot counters
  reference `vault_peers`. Browser roles have no direct access.
- A known pre-edit clock can prioritize candidate snapshots. The advertised counters are hints only.
  Always verify the decrypted document can merge the pending and remote updates.
- During recovery, try likely matches first, newest first within each group. Import each into a
  separate document and use its actual version to request missing changes. Include pending local
  changes and require causal closure before using a replacement.
- Fall back to the complete verified log if no compatible snapshot remains. Never treat a transport
  error or denied session as authorization for a bulk recovery.

## Alias checks during replication

Inspect the merged Loro diff on the detached document before publishing a pull. Skip full
transaction-tree serialization. Check alias changes and structural edits, including dependencies
released by this import. Preserve one publication per pull and reject unreadable updates.

## Selective catch-up

- A device can use its decrypted snapshot after pending local edits have been replayed. Display
  background catch-up through the existing sync indicator and preserve writes made during the pull.
- Use the live Loro document version after import. Capture snapshot metadata at export, before
  asynchronous encryption. Never use timestamps or the advertised snapshot vector to skip edits.
- Before encrypting each update, extract its partial start and end vectors with
  `decodeImportBlobMeta`. Preserve decimal peer IDs as strings. Keep ranges through retries and
  re-encryption. A document clock can include peers that did not contribute to this payload.
- Keep `LocalUpdate` records in the existing IndexedDB `ops` store. Send pending batches through
  `sync.pushUpdates`. The server indexes their exclusive counter ranges in `vault_update_ranges`.
- A `vault_updates` row is one encrypted Loro update. Loro may merge successive commits into a
  single change even when local update subscriptions emit separate payloads.
- `read_missing_ops` selects a payload once if any exclusive end exceeds the requester’s counter for
  that peer. An unknown peer starts at zero. An uncertain request clock requires full replay. Use
  timestamp and ID only to page this result. Never persist them as a sync checkpoint.
- A shallow snapshot can lack history needed to merge older concurrent edits. Keep pending records
  durable and surface synchronization failures.

## Rotation

- Carry the vault key version on writes. Version one also covers pre-rotation local rows.
- Load the authenticated key history before replaying immutable ciphertext. Never replay a stale
  pending row to the server under its original key. Re-encrypt it in a local transaction while
  preserving the Loro change identity.
- Lock waits for durable storage. When only memory holds edits, keep the document mounted behind the
  lock screen until a retry saves them.

## Persistence Flow

| Event            | IndexedDB              | Server              |
| ---------------- | ---------------------- | ------------------- |
| Local change     | **Immediate**          | **Throttled** (~2s) |
| Tab hidden/close | Immediate              | Flush pending       |
| Cold start       | Load snapshot → usable | Background sync     |

Use `useTypingSync` for controls that commit each input event. Persist every change immediately. On
blur, flush pending uploads after local encryption. Only combine contiguous counters from the same
typing group when the document can export those exact edits. Freeze the outgoing ID and ciphertext
in one IndexedDB transaction before sending. Retry those bytes unchanged.

## Critical Rules

1. **IndexedDB writes immediate** - crash safety
2. **Server pushes throttled** - use `lodash-es` throttle, ~2s
3. **Encrypt before storage** - never plaintext in IndexedDB or server
4. **Version vectors** - send one per pull or snapshot. Each encrypted update carries only its own
   peer ranges.
5. **`has_unpushed` flag critical** - server must send ops (not snapshot) if client has local
   changes
6. **Flush on visibility change** - don't lose data on tab switch

## Key Details

- loro-mirror auto-commits on `setState()` - no manual debouncing
- `subscribeLocalUpdates` fires after each commit with binary update
- Snapshot refresh at 500 encrypted updates or 5 MiB of encoded changes

## Conflict Resolution

Loro handles automatically: last-write-wins per field, set union for arrays.

## UI States

- **Saved** - all pushed
- **Saving...** - pending in buffer
- **Offline** - can't reach server
