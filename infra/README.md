# Production infrastructure

Run infrastructure commands through `run infra`; do not log in to Pulumi or 1Password manually. The
wrapper prompts for a MoneyFlow-vault service-account token and resolves the provider credentials.
Ordinary infrastructure commands need read access to that vault. Announce the command and token
dialog before invoking it. Review a preview before applying production changes.

The production program manages the imported GitHub repository, Vercel project, and Supabase project,
plus a dedicated Supabase application key, five production-only Vercel variables, and the
main-branch ruleset. The three imported projects remain protected from deletion or replacement.

Vercel functions run in Sydney alongside Supabase. Preview deployments require Vercel
authentication; production URLs are public. GitHub's administrator role can bypass the `main`
ruleset, allowing the personal repository owner to recover from a deployment problem. Other writers
must use PRs and cannot force-push or delete `main`. No CI approvals or review counts are required
for the solo-owner workflow.

Only `SUPABASE_SECRET_KEY` and `SUPABASE_JWT_SECRET` are server secrets sent to Vercel. The
application key is created by Pulumi; the existing JWT secret is read from Supabase's Management API
and wrapped as a Pulumi secret. Provider tokens and the database password stay out of Vercel.
Browser-facing configuration and the canonical app origin use Vercel's Config classification. All
five variables target Production only.

## Adopting the existing environment variables

`import-production-environment.json` records the three manually created production variables found
on 2026-12-27. It contains IDs only, not values. Importing them changes Pulumi state, not production
settings:

```sh
run infra import --file import-production-environment.json --stack production \
  --generate-code=false --protect=false --non-interactive --yes --suppress-outputs
```

The manifest uses the existing explicit Vercel provider. Do not run it again after the legacy
variables have been removed. If adoption has not yet completed, a preview may incorrectly propose
creating the existing URL variable and will not yet show the legacy deletions.

After importing, review the live refreshed preview:

```sh
run infra preview --stack production --refresh --diff --non-interactive --suppress-outputs
```

Expected changes for the initial configuration rollout: update the Vercel project, create the
dedicated application key and main ruleset, configure the five production variables, and delete
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Existing deployments retain their
build's environment; a new production deployment is required to use the new variables.

`run infra inspect-production` reads environment metadata, the current production deployment and
Supabase migration history without printing credentials or variable values. Schema deployment and
its production verification are separate from infrastructure configuration; do not treat a zero
resource diff as proof that the application or migrations are deployed.

`run check` includes app, CLI and infrastructure type checking, lint, formatting, and the existing
unit, CLI and browser suites. A live Pulumi preview remains necessary to validate provider behavior.
