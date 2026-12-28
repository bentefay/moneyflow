---
description: Initial database baseline and isolated migration validation
paths:
    - "supabase/**"
    - "tests/database/**"
---

# Database migrations

- Author current objects in `supabase/schemas/`. Use `run db migration change_name`, review
  generated SQL for data preservation and access control, then `run db schema-check`. Commit
  declarations and versioned SQL together. Never apply automatically during generation.
- `run db schema-export` stages a local snapshot for review. Preserve explicit platform grants and
  publication ownership even when the exporter assumes them. Keep manual transitions in migrations.
- `001_initial_schema.sql` consolidates the unreleased 005–011 history. Future released schema
  changes belong in new migrations; do not rewrite an applied baseline.
- A public-schema dump alone is incomplete: preserve MoneyFlow's policies on `realtime.messages`,
  its grants and `supabase_realtime` publication membership. Preserve function ACLs, RLS flags,
  default privileges, append-only triggers and the compatibility view as well.
- Supabase supplies permissive default privileges. Reset inherited application-object grants before
  applying the intended ACLs; merely emitting positive grants from a dump can retain unintended
  access on a fresh project.
- Run `python3 tests/database/check-baseline.py` against the local Supabase container to validate
  the initial baseline. It owns disposable databases, checks schema/publication parity against the
  pinned historical chain, and runs the legacy and current pgTAP audits. Do not reset the shared
  development database to perform this comparison.
- The legacy fixture and audit are historical tests, intentionally executed at 005 and 009 by the
  check. Their old migration-history assertion is not the current deployment history.
- Existing databases need verified schema reconciliation before marking the new baseline applied.
  Migration history repair is not a substitute for applying missing schema changes. See
  `tests/database/README.md` for the hosted-005 transition and the discarded legacy-column caveat.
