# Database migration checks

`supabase/migrations/001_initial_schema.sql` is the single pre-release baseline. It represents the
final schema of migrations 005–011, including Realtime policies and publication membership outside
the `public` schema. Historical migrations remain available in git at
`df3f1fd2c5737c2a06b36978bc1913bdeccef30c`.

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
   paths, forced RLS, triggers, the archive/view and Realtime changes. Test upgrades with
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

With the local Supabase containers running and the pinned Git commit available, validate the
baseline with:

```sh
python3 tests/database/check-baseline.py
```

The check creates two uniquely named temporary databases in `supabase_db_moneyflow`. It copies only
the local platform's Realtime schema, applies the historical chain in one database and the baseline
in the other, and compares PostgreSQL schema dumps plus publication membership. Permissive Supabase
default grants are installed before both paths so missing revocations cannot silently pass. The
shared development database and its application rows are never changed. Temporary databases and
container files are removed on completion or failure.

The historical path loads `legacy-upgrade-fixture.sql` after 005, then runs the unchanged
`legacy-upgrade-audit.sql` after 009. That audit intentionally expects historical migration versions
005–009. The fresh baseline runs `rls-audit.sql`, covering 001 access rules, nonce replay, grant
rotation, append-only operations, passkey tables and the indexed Realtime policy. These audits write
synthetic rows inside test transactions; never run them on production.

After checking 001, the script applies the later migrations in filename order to the same disposable
database. `session-access.sql` checks default privileges, delegation scope and expiry, channel
permissions, grant removal, transactional rotation, encrypted history and stale writes.
`invite-access.sql` checks invitation authority. `genesis-access.sql` checks atomic vault creation.
`snapshot-history.sql` covers up to five encrypted snapshots per vault (latest plus four distinct
predecessors), rollback, deletion and isolation. Increasing the limit cannot recover older snapshots
already discarded. Keep historical assertions pinned to the schema they exercise.

`vault-access.sql` and `runtime-defaults.sql` exercise the upgraded runtime privileges. The server
can access public application data only through explicitly granted functions. The API authenticates
the principal. Each vault read checks live membership and any supplied delegation. Browser sync
grants retain their separate RLS path. Leaving revokes sessions and Realtime grants. Voluntary
departure does not rotate the encryption key. Statement and row triggers reject truncation, changes
and deletion of operations. Administrators can alter triggers.

Coordinate deployment so every server instance uses the scoped functions before removing direct
grants. For a rolling rollout, install the functions with their explicit ACLs first, switch all
instances, then revoke old grants. Confirm scheduled cleanup runs under postgres. The local
migration files target a coordinated cutover.

The function default migration revokes global PUBLIC execution for future routines created by
`postgres`. Per-schema default privileges are additive. If a deployment uses a different migration
role, review its defaults separately. Explicitly grant each routine to the intended callers and
rerun the synthetic default-privilege test after migration changes.

## Existing databases

The hosted project `jyzsetsvvhawrbmhzyas` recorded only 005 at handoff. The production coordinator
owns reconciliation. Keep automated deployments disabled until schema and history are verified.

Do not run the baseline over an existing application schema. A database recording 005 must first be
checked for drift, upgraded with the original 006–011 from the pinned revision, and verified against
the baseline before its migration history is repaired to 001. Migration 009 permanently drops the
unused `user_data.encrypted_data` column; preserve a backup or explicitly approve discarding its
contents before that upgrade. Vault keys, snapshots and operations remain in their own tables.

Only after schema verification should the old 005–011 history entries be marked reverted and 001
marked applied using Supabase migration repair. Those commands change history rather than running
schema SQL. Verify the resulting remote migration list before enabling automatic GitHub production
deployment. The same history reconciliation is needed for an existing local database; this check
deliberately does not perform it on the shared development database.
