#!/usr/bin/env python3
"""Compare the initial schema with its pre-release history in disposable local databases.

Only schema metadata is read from the running local Supabase container. Application rows are never
copied, and the shared postgres database is never reset. PostgreSQL's own dump/restore tools handle
the SQL; the restore list excludes only MoneyFlow's two Realtime policies until migrations add them.
"""

from concurrent.futures import ThreadPoolExecutor
import difflib
from pathlib import Path
import re
import subprocess
import tempfile
import uuid


ROOT = Path(__file__).resolve().parents[2]
CONTAINER = "supabase_db_moneyflow"
HISTORICAL_REVISION = "df3f1fd2c5737c2a06b36978bc1913bdeccef30c"
HISTORICAL_MIGRATIONS = (
    "005_vault_ops.sql",
    "006_rls_hardening.sql",
    "007_realtime_authorization.sql",
    "008_realtime_authorization_lifecycle.sql",
    "009_remove_unused_user_state.sql",
    "010_passkey_credentials.sql",
    "011_realtime_read_scope.sql",
)


def command(*args, contents=None):
    return subprocess.run(
        args, input=contents, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True
    ).stdout


def sql(database, contents):
    return command(
        "docker", "exec", "-i", CONTAINER, "psql", "-w", "-U", "postgres", "-d",
        database, "-v", "ON_ERROR_STOP=1", "-At", contents=contents.encode()
    ).decode()


def assert_tap(database, filename):
    output = sql(database, (ROOT / "tests/database" / filename).read_text())
    if re.search(r"^not ok\b|^# Looks like", output, re.MULTILINE):
        raise RuntimeError(f"{filename} failed:\n{output}")
    passed = len(re.findall(r"^ok \d+", output, re.MULTILINE))
    if not passed:
        raise RuntimeError(f"{filename} produced no test results")
    print(f"{filename}: {passed} assertions passed")


def assert_concurrent_snapshot_retention(database):
    """Concurrent writers must leave five ordered snapshots with their own counters."""
    vault_id = uuid.UUID(sql(database, """
        SELECT public.create_vault_for_owner(repeat('1',64),'d3JhcHBlZA==','cHVibGlj');
    """).strip())

    def save_snapshot(number):
        sql(database, f"""
            BEGIN;
            SET LOCAL ROLE service_role;
            SELECT public.save_vault_snapshot(
                '{vault_id}',repeat('1',64),encode(convert_to('test-{number}','UTF8'),'base64'),
                'vector-{number}',{number},'clock',jsonb_build_object('1',{number}));
            SELECT pg_sleep(0.05);
            COMMIT;
        """)

    with ThreadPoolExecutor(max_workers=4) as connections:
        list(connections.map(save_snapshot, range(1, 9)))
    result = sql(database, f"""
        SELECT count(*), min(s.revision), max(s.revision), count(DISTINCT s.revision),
               count(*) FILTER (WHERE v.counter = s.version)
        FROM public.vault_snapshots s
        LEFT JOIN public.vault_snapshot_versions v ON v.snapshot_id=s.id
        WHERE s.vault_id='{vault_id}';
    """).strip()
    if result != "5|4|8|5|5":
        raise RuntimeError("Concurrent saves must retain five snapshots with matching counters")
    print("Concurrent snapshot writes: five distinct snapshots and matching counters")


def assert_single_invite_winner(database):
    """Race two distinct identities on a fresh synthetic vault in the disposable database."""
    vault_id = uuid.UUID(sql(database, """
        SELECT public.create_vault_for_owner(repeat('1',64),'d3JhcHBlZA==','cHVibGlj');
    """).strip())
    invite_id = uuid.UUID(sql(database, f"""
        SELECT id FROM public.create_vault_invite(
            '{vault_id}',repeat('1',64),'race',repeat('a',44),'d3JhcHBlZA==','member',48,false,1);
    """).strip())

    def redeem(actor):
        # Keep the winning row locked long enough for the other connection to contend.
        return int(sql(database, f"""
            BEGIN;
            SET LOCAL ROLE service_role;
            SELECT count(*) FROM public.accept_vault_invite(
                '{invite_id}','{vault_id}','member','race',repeat('a',44),repeat('{actor}',64),
                'd3JhcHBlZA==','cHVibGlj');
            SELECT pg_sleep(0.25);
            COMMIT;
        """).splitlines()[2])

    with ThreadPoolExecutor(max_workers=2) as connections:
        counts = sorted(connections.map(redeem, ["2", "3"]))
    actual = sql(database, f"""
        SELECT count(*) FROM public.vault_memberships WHERE vault_id='{vault_id}' AND role='member';
        SELECT count(*) FROM public.vault_invites WHERE id='{invite_id}';
    """).splitlines()
    if counts != [0, 1] or actual != ["1", "0"]:
        raise RuntimeError("A single invite must admit exactly one member and be consumed")
    print("Concurrent invite redemption: one member admitted, no residual invite")


def normalized_schema(database):
    dump = command(
        "docker", "exec", CONTAINER, "pg_dump", "-w", "-U", "postgres", "-d",
        database, "--schema-only", "--schema=public", "--schema=realtime", "--no-owner"
    ).decode()
    # pg_dump's random psql restriction token is not part of the database schema.
    return "\n".join(
        line for line in dump.splitlines()
        if not line.startswith(("\\restrict ", "\\unrestrict "))
    )


def publication(database):
    return sql(database, """
        SELECT pubname, schemaname, tablename, attnames::text, rowfilter
        FROM pg_publication_tables ORDER BY pubname, schemaname, tablename;
    """)


def main():
    suffix = uuid.uuid4().hex[:12]
    chain = f"mf_baseline_chain_{suffix}"
    fresh = f"mf_baseline_fresh_{suffix}"
    archive = f"/tmp/mf_baseline_{suffix}.dump"
    restore_list = f"/tmp/mf_baseline_{suffix}.list"
    created = []
    try:
        with tempfile.TemporaryDirectory(prefix="moneyflow-baseline-") as directory:
            files = Path(directory)
            (files / "platform.dump").write_bytes(command(
                "docker", "exec", CONTAINER, "pg_dump", "-w", "-U", "postgres", "-d",
                "postgres", "--schema-only", "--schema=realtime", "--format=custom"
            ))
            command("docker", "cp", str(files / "platform.dump"), f"{CONTAINER}:{archive}")
            listing = command("docker", "exec", CONTAINER, "pg_restore", "--list", archive).decode()
            (files / "platform.list").write_text("\n".join(
                line for line in listing.splitlines()
                if not (" POLICY realtime " in line and "MoneyFlow private Realtime" in line)
            ) + "\n")
            command("docker", "cp", str(files / "platform.list"), f"{CONTAINER}:{restore_list}")
            for database in (chain, fresh):
                command("docker", "exec", CONTAINER, "createdb", "-w", "-U", "postgres",
                        "--owner=postgres", "--template=template0", database)
                created.append(database)
                # Use the existing local container credential internally; never read or print it.
                command("docker", "exec", CONTAINER, "sh", "-c",
                        'PGPASSWORD="$POSTGRES_PASSWORD" exec pg_restore -w -U supabase_admin '
                        f"--exit-on-error --use-list={restore_list} --dbname={database} {archive}")
                sql(database, """
                    CREATE SCHEMA extensions;
                    CREATE SCHEMA graphql;
                    CREATE SCHEMA vault;
                    CREATE PUBLICATION supabase_realtime;
                    -- Exercise the permissive defaults a fresh Supabase installation supplies.
                    ALTER DEFAULT PRIVILEGES IN SCHEMA public
                        GRANT ALL ON TABLES TO anon, authenticated, service_role;
                    ALTER DEFAULT PRIVILEGES IN SCHEMA public
                        GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
                    ALTER DEFAULT PRIVILEGES IN SCHEMA public
                        GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
                """)

            sql(chain, """
                CREATE SCHEMA supabase_migrations;
                CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY);
            """)
            for filename in HISTORICAL_MIGRATIONS:
                migration = command("git", "-C", str(ROOT), "show",
                                    f"{HISTORICAL_REVISION}:supabase/migrations/{filename}").decode()
                sql(chain, migration)
                sql(chain, f"INSERT INTO supabase_migrations.schema_migrations VALUES ('{filename[:3]}');")
                if filename.startswith("005_"):
                    sql(chain, (ROOT / "tests/database/legacy-upgrade-fixture.sql").read_text())
                if filename.startswith("009_"):
                    assert_tap(chain, "legacy-upgrade-audit.sql")

            baseline = ROOT / "supabase/migrations/001_initial_schema.sql"
            sql(fresh, baseline.read_text())
            expected, actual = normalized_schema(chain), normalized_schema(fresh)
            if expected != actual:
                difference = "\n".join(difflib.unified_diff(
                    expected.splitlines(), actual.splitlines(), fromfile="old-chain", tofile="baseline"
                ))
                raise RuntimeError(f"Schema parity failed:\n{difference}")
            if publication(chain) != publication(fresh):
                raise RuntimeError("Realtime publication membership differs")
            print("Old chain and fresh baseline: identical public/Realtime schema and publication")
            assert_tap(fresh, "rls-audit.sql")
            # Preserve the historical baseline comparison before testing the upgraded schema.
            for migration in sorted(baseline.parent.glob("*.sql")):
                if migration != baseline:
                    sql(fresh, "BEGIN;\n" + migration.read_text() + "\nCOMMIT;")
            assert_tap(fresh, "session-access.sql")
            assert_tap(fresh, "invite-access.sql")
            assert_tap(fresh, "genesis-access.sql")
            assert_tap(fresh, "snapshot-history.sql")
            assert_tap(fresh, "vault-access.sql")
            assert_tap(fresh, "operation-ranges.sql")
            assert_tap(fresh, "runtime-defaults.sql")
            assert_single_invite_winner(fresh)
            assert_concurrent_snapshot_retention(fresh)
    finally:
        for database in reversed(created):
            command("docker", "exec", CONTAINER, "dropdb", "-w", "-U", "postgres", database)
        command("docker", "exec", CONTAINER, "rm", "-f", archive, restore_list)


if __name__ == "__main__":
    main()
