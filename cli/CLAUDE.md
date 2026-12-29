# CLI

TypeScript CLI built on [Optique](https://optique.dev/) and run by Bun. `run` is the entry point for
every development, CI and maintenance task; the root `package.json` has no `scripts`.

## Usage

```bash
run --help                 # every command; `run <command> --help` for one
run dev                    # Next.js dev server (Turbopack); extra args go to `next dev`
run dev seed list          # disposable local scenarios, see README.md
run dev identity list      # share local test IDs with agents, never phrases
run build | run start      # production build / serve it
run check                  # every pre-commit gate, in order, stopping at the first failure
run tsc [app|cli|infra|all] # type check (default all); --watch for a single target
run lint                   # oxlint; extra args are passed through
run format [--check] [PATH...]
run test unit|cli [--watch] [--filter TEXT]...
run test e2e [playwright args...]  # e.g. --ui, --reporter=html, a spec path
run browser install | run browser <playwright-cli args...>
run db start|stop|reset|types
run db schema-export       # local export to a fresh temporary directory
run db migration NAME      # strict pg-delta sync from history, no apply
run db schema-check        # same sync in a temporary copy, fails on drift
run deps outdated [--all]  # updates old enough to pass the minimum release age
run infra <pulumi args>    # Pulumi with credentials from a MoneyTag service-account token dialog
run infra annotate-secrets # append access/usage notes to six 1Password items; requires write access
run infra inspect-production # read-only Vercel metadata and Supabase migration history; hides values
run infra release-moneythread-pr HEAD # authorized feat-moneythread-domain PR release; reviewed clean SHA
run infra release-origin-pr HEAD # authorized canonical-origin fix branch PR create/update/ready/merge
run infra release-pr HEAD # authorized PR77 update/ready/merge guarded by reviewed clean HEAD
run infra inspect-vault-metadata # read-only sanitized metadata for all active MoneyTag vault items
run infra inspect-domains # read-only moneytag.me ownership, routing records and project attachment
run infra inspect-release # read-only Vercel production deployment SHA/status and migration history
run infra inspect-migrations # read-only Supabase schema fingerprints and aggregate counts
run infra reset-migrations # explicitly authorized destructive reset to the reviewed baseline; no seeds
```

`run` is on `PATH` through the flake's `shellHook`, which direnv loads. Outside the dev shell, call
`cli/bin/run` directly.

`infra annotate-secrets` always prompts for a write-enabled MoneyTag service account. It preserves
existing notes, verifies other item fields after updating, and never logs item values. Ordinary
Pulumi operations need only read access. Neither operation uses 1Password desktop-app approval.

`run check` includes the infrastructure TypeScript project. `infra inspect-production` prints only
allowlisted metadata, never environment-variable values or API response bodies on failure.

`infra inspect-migrations` uses the Management API read-only SQL endpoint with fixed queries. It
emits schema fingerprints and counts only, never row values, for the historical005 layout or current
baseline. It does not apply migrations or repair history.

Credential requests accept `--request-id`, `--requester`, and `--reason` **before** the forwarded
command, for example:

```bash
run infra --request-id prod-config-preview-01 --requester production_config --reason "Preview production configuration before applying it" preview --stack production --diff --non-interactive
```

The CLI and dialog show the same compact summary: purpose first, operation effect, requester and
matching request ID, then the required MoneyTag 1Password token access. The requester remains a
caller-supplied label, not authenticated identity. Checkout paths, process IDs and command arguments
are omitted from the dialog. Manual callers may omit metadata; the CLI generates an ID and uses an
unspecified-caller label and operation-derived purpose.

Agents must supply all three metadata options. A worker sends the coordinator its request ID,
requester, exact command, plain-language purpose, credential scope and production impact. The
coordinator announces those details to the user, then acknowledges that the worker may open the
matching dialog. A worker must wait for that acknowledgement. This is coordination guidance, not an
IPC or approval system built into the CLI. Never put tokens or secret values in request metadata.

## Structure

```
cli/
├── bin/run          # Entry point: installs missing node_modules, then `bun cli/bin/run.ts`
├── bin/run.ts       # Runs the root parser and dispatches the parsed command
├── commands/        # Thin Optique wrappers: arguments and options only
│   └── index.ts     # The root `or(...)` parser and the exhaustive dispatch switch
├── lib/             # Implementation logic
└── tests/           # vitest, run with `run test cli`
```

Commands define a parser and delegate to `lib/` through a lazy import, so `run --help` never loads
implementation code:

```typescript
// commands/example.ts
export const exampleCommand = command(
    "example",
    object({ command: constant("example"), force: option("--force") }),
    { description: message`Does the example thing` }
);

export const example = async ({ force }: InferValue<typeof exampleCommand>) =>
    (await import("../lib/example")).doThing({ force });
```

Every parsed value carries a unique `command` constant. `commands/index.ts` switches on it, so
adding a command means adding its parser to `cli` and a `case` to `dispatch`; TypeScript rejects a
missing case through the `ExitCode` return type.

## Conventions

- **Run tools through `lib/exec.ts`.** `exec(command, args)` prepends the repo's
  `node_modules/.bin`, inherits stdio, never uses a shell, and resolves with the exit code.
  `execCapture` captures stdout instead. Ctrl-C reaches the child directly; `exec` waits for it.
- **Return exit codes, don't throw** for expected failures. Sequences use `lib/steps.ts` `runSteps`,
  which stops at the first non-zero code.
- **Prefer `node:` APIs in `lib/`** so it stays testable under vitest, which runs on Node. Keep Bun
  APIs (`Bun.file`, `Bun.TOML`) in small modules that tests don't import, like
  `lib/deps/minimumReleaseAge.ts`.
- **`lib/realtimeJwtSecret.ts` is shared with `playwright.config.ts` and the integration tests.**
  Keep it to `node:` APIs. `run dev` and `run start` use it to pass `SUPABASE_JWT_SECRET` from the
  local Realtime container when the environment doesn't set one.
- **Parsers are pure, so test them.** `tests/parser.test.ts` checks argv against the parsed value
  with `parseSync`; add a row for every new command or option.

## Dependencies

The CLI is its own Bun project with its own `bun.lock`. `cli/bunfig.toml` is a symlink to the root
`bunfig.toml`, so both installs share one minimum release age. Packages the root already provides
(`vitest`, `fast-check`, `typescript`, `@types/node`) resolve from the root `node_modules` and are
not repeated here; bump them in the root `package.json`.

`infra reset-migrations` is the explicitly authorized destructive replacement for historical
reconciliation. It uses the absolute repository CLI at verified version3.8.0, pins the reviewed
baseline SHA256, resets only the validated production pooler target without seeds, and verifies one
20261229123055 history entry plus application catalog/RLS/ACL/publication fingerprints before
reporting success. The temporary baseline prepends creation of extension namespaces removed by
remote reset. Disable automatic production deployment before execution; every agent credential
request still requires coordinator announcement and acknowledgement.

`infra annotate-secrets` also updates the four audited nonsecret Text token-name labels from
`moneyflow-pulumi` to `moneytag-pulumi`. This changes stored labels only, not provider token names
or credentials. Exact legacy notes are corrected; unrelated notes and credential fields are
retained.

`run infra annotate-secrets supabase` updates only the existing MoneyTag Supabase for Pulumi
creation/rotation instructions. It reads no other full items, does not generate a provider token,
and preserves all credential and expiry fields. The instructions describe manual token generation
and storage.

## MoneyTag 1Password notes

Keep the seven non-secret note templates in `infra/1password-notes/`. The file `supabase.txt`
corresponds to MoneyTag Supabase for Pulumi. The CLI uses the text after the access and usage
heading for the managed descriptions. The targeted Supabase command takes only the creation section
from `supabase.txt`. Other sections remain reference copies for comparison.

Before editing an item, read its current notes using filtered fields and save a private backup
outside Git. Compare the live version and notes again immediately before writing. Preserve unrelated
text and stop on conflicting edits. Use a notes-only edit and check the saved text. When credentials
must stay unread, use filtered `op item get` and a `notesPlain` assignment. The SDK annotation
commands load whole items in memory. Never put field values, private additions, vault exports or
credential material in these templates.

Pulumi keeps using MoneyTag Supabase for Pulumi. The migration, production and release inspections
and the reset command use MoneyTag Supabase Database Administration. The new item's credential
starts as a placeholder. Replace it with a scoped token before inspection. The migration inspection
reads just that token. The reset also needs MoneyTag Supabase DB password. The legacy six-item
annotation command leaves the administration item untouched.
