# Database migration checks

`supabase/migrations/20261229123055_initial_schema.sql` installs the complete MoneyTag schema on a
fresh Supabase project. It includes the Realtime policies and publication, explicit permissions and
default privileges. Each `vault_updates` row holds one encrypted Loro update. Its peer and counter
ranges live in `vault_update_ranges`.

## Authoring changes

Use Docker and the repository's pinned Supabase CLI through `run`. Follow the
[Supabase declarative workflow](https://supabase.com/docs/guides/local-development/declarative-database-schemas)
with [pg-delta](https://supabase.com/docs/guides/local-development/diff-engines) enabled in
`supabase/config.toml`.

1. Edit current SQL in `supabase/schemas/`. Keep related policies, grants, indexes and triggers with
   their object. Add new objects as SQL files. Let pg-delta resolve dependencies. Keep transaction
   boundaries, data moves and backfills out of the declarations.
2. Run `run db migration add_note` with a descriptive lowercase snake_case name. This runs
   `db schema declarative sync --strict-coverage --no-apply` against migration history in shadow
   databases. It writes a timestamped migration only when there is a difference. Studio edits and
   local data are invisible to sync.
3. Read the entire migration. Replace destructive drop/create pairs with appropriate renames, staged
   backfills or safe transitions. Review locks, grants, default privileges, security-definer search
   paths, forced RLS, triggers, the quarantine table and Realtime changes. Test upgrades with
   representative data in a disposable project before shipping.
4. Run `run db schema-check`. It runs the same sync in a temporary copy, prints pending SQL and
   exits nonzero on drift or failure. Commit declarations and reviewed migrations together. Never
   rewrite a released migration. Regenerate types from an up-to-date local stack when needed.

For inspection, `run db schema-export` uses `generate --local --strict-coverage` and prints a fresh
temporary directory. Compare it with the tracked tree, then remove the temporary directory. The
initial export came from a disposable Supabase stack with only 001 applied. Keep the generated
`.pgdelta-export.json` metadata. The platform supplies some extensions and privileges. Keep the
explicit authenticated grant on `realtime.messages` and publication owner even if a fresh export
omits them. Never replace declarations wholesale from a development database.

Strict coverage catches unsupported objects reported by the engine. It cannot prove runtime
permissions or data preservation. For unsupported DDL such as custom operators, retain dependency
SQL under `schemas/_custom/` and write an ordered manual migration before any dependent migration.
Investigate coverage failures explicitly. For data-only changes create a versioned SQL migration
manually. A clean sync alone cannot verify those changes.

## Historical parity

Run the following check with the local Supabase containers running and both Git revisions below
available locally.

```sh
python3 tests/database/check-baseline.py
```

The check creates three temporary databases in `supabase_db_moneyflow`. It copies only the local
platform's Realtime schema and installs permissive Supabase defaults so missing revocations are
visible. It uses synthetic fixtures, leaves the shared development database untouched and removes
the temporary databases and container files on completion or failure.

1. The historical chain at `df3f1fd2c5737c2a06b36978bc1913bdeccef30c` loads
   `legacy-upgrade-fixture.sql` after 005 and runs `legacy-upgrade-audit.sql` after 009. That audit
   expects migration versions 005–009.
2. The previous baseline at `655df49281dd61e0cb2d3679b5e76c38b71ee125` must match 005–011. The check
   runs `rls-audit.sql` on 001 before applying the other 15 migrations from that revision.
3. The fresh baseline must match the resulting schema after accounting for the two table renames and
   associated names and comments. The check compares public and Realtime schema dumps, including
   grants and function bodies, and verifies publication ownership, settings and membership.

The check then applies any newer migrations to the fresh database and runs the current tests.
`operation-ranges.sql` verifies selective catch-up and index privileges. `session-access.sql` checks
default privileges, delegation scope and expiry, channel permissions, grant removal, transactional
rotation, encrypted history and stale writes. `invite-access.sql` checks invitation authority.
`genesis-access.sql` checks atomic vault creation. `snapshot-history.sql` covers up to five
encrypted snapshots per vault (latest plus four distinct predecessors), rollback, deletion and
isolation. Increasing the limit cannot recover older snapshots already discarded. Keep historical
assertions pinned to the schema they exercise.

`vault-access.sql` and `runtime-defaults.sql` exercise the upgraded runtime privileges. The server
can access public application data only through explicitly granted functions. The API authenticates
the principal. Each vault read checks live membership and any supplied delegation. Browser sync
grants retain their separate RLS path. Leaving revokes sessions and Realtime grants. Voluntary
departure does not rotate the encryption key. Statement and row triggers reject truncation, changes
and deletion of encrypted updates. Administrators can alter triggers.

Confirm scheduled cleanup runs under postgres. The baseline revokes global PUBLIC execution for
future routines created by `postgres`. Per-schema default privileges are additive. If a deployment
uses a different migration role, review its defaults separately. Explicitly grant each routine to
the intended callers and rerun the synthetic default-privilege test after migration changes.

## Existing databases

Do not apply this baseline over an existing application schema. It includes no data conversion.
Changing the migration history alone leaves the old tables, permissions and functions in place. Any
reset requires separate authorization and discards existing data. Keep deployment coordinated with
the new server and clients, including the Realtime table claim.

For historical 005 installations, migration 009 in the old 006–011 upgrade path permanently drops
the unused `user_data.encrypted_data` column. Preserve a backup or explicitly approve discarding
that data before any such upgrade. That path ends at the historical 001 schema.
