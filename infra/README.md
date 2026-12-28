# Production infrastructure

Run infrastructure commands through `run infra`; do not log in to Pulumi or 1Password manually. The
wrapper prompts for a MoneyThread-vault service-account token and resolves the provider credentials.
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

The desired canonical production origin is `https://moneythread.me`. Pulumi sets
`NEXT_PUBLIC_APP_ORIGIN` to this exact origin; passkey verification derives its trusted RP ID from
that configuration, never request headers. A production rebuild is required after changing it.
Passkeys created for previous `moneyflowvault.vercel.app` or
`moneyflow-bens-projects-6a7cb393.vercel.app` hostnames cannot transparently migrate: users must
recover with their seed phrase and register a passkey on the canonical hostname.

## Manual GitHub integration setup — 2026-12-28

These settings were configured outside Pulumi and are not evidence of Pulumi coverage:

- Installed the Vercel and Supabase GitHub Apps on `bentefay`, each restricted to the
  `bentefay/moneyflow` repository. Installation settings were verified in user-provided screenshots.
- Connected the Supabase project to `bentefay/moneyflow`, with working directory `.` and production
  branch `main`. Automatic preview branching is off. These settings were shown in the dashboard.
- The user reports revoking both apps under GitHub **Authorized GitHub Apps**, while retaining their
  installations under **Installed GitHub Apps**. These were GitHub App user authorizations, not
  OAuth App installations. No post-revocation deployment has yet verified continued operation.
- Revoking user authorization removes the grant to act on that user's behalf; it does not remove the
  installation's repository permissions. Supabase may request authorization again to list
  repositories or change the project connection. Do not silently reauthorize either app.
- The separate Supabase-to-Vercel integration has not been installed; Pulumi manages the Vercel
  production environment variables.

**Hosted reset completed — 2026-12-28:** the user disabled Supabase **Deploy to production** before
request `prod-migration-reset-01`. The official CLI reset completed successfully without seed data,
retaining project `jyzsetsvvhawrbmhzyas`. Hosted migration history is exactly
`001 / initial_schema`. Application schema fingerprints matched the tested reset reference,
including RLS, policies, functions, ACLs, constraints, indexes, triggers, views and Realtime
publication configuration. Platform extension versions and `supabase_admin` default ACLs were
excluded from cross-environment comparison. The user subsequently re-enabled Supabase **Deploy to
production** after the initial release. GitHub integration operation after user-authorization
revocation remains unverified.

## Rollout verification — 2026-12-28

Request `prod-final-preview-01` completed a refreshed Pulumi preview with **14 resources unchanged**
and no resource changes. Outputs were suppressed. Read-only release inspection found Vercel serving
`main` commit `b700dc378700123a745d8b753cad43642e782cdf` and confirmed hosted migration `001`. The
infrastructure branch still requires PR merge and deployment verification; these checks do not
establish that the application release is complete.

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

## MoneyThread custom domain staging

The purchased `moneythread.me` apex was already attached to the production Vercel project when
inspected. Import that attachment with `import-moneythread-domain.json` before applying its
resource; this adopts state without changing live routing. The protected `moneythread-www` desired
attachment redirects to the apex with HTTP308. Domain resources do not wait for readiness while DNS
delegation is pending.

Public apex DNS and HTTPS now resolve successfully: an anonymous request to `https://moneythread.me`
returned200 with valid TLS. The desired canonical origin is staged as `https://moneythread.me`, but
credential resolution has blocked Pulumi work: the existing apex is **not yet imported**, the new
origin is **not yet applied**, and a production rebuild using it is **not yet verified**. Current
production retains the previous configured origin until apply and deployment complete. WWW readiness
remains unverified.

The initial inspection found verified Vercel ownership, intended nameservers `ns1.vercel-dns.com`
and `ns2.vercel-dns.com`, but no delegated nameservers and no accepted certificate challenges.
DNS-record inventory returned403, so no DNS record ownership or write access has been established.
Do not guess records or modify DNS until the actual zone can be inspected.
`run infra inspect-domains` reports allowlisted ownership, recommended routing records and project
attachments; a nonnull pagination cursor means inventory is incomplete.

After importing the existing apex, review a refreshed preview of the domain attachments and
canonical origin change, then apply and merge for a fresh production build. Existing passkeys and
browser storage remain bound to their original hostname; recovery on the new hostname is required.

## Existing GitHub repository rename

The repository was renamed outside Pulumi to `bentefay/moneythread`; its verified GitHub repository
ID remains `140139877`, default branch `main`, and homepage `https://moneythread.me`. Desired GitHub
name and Vercel Git repository reference follow that existing rename. The Pulumi logical repository
name `moneyflow`, ruleset logical name `main`, provider names/owner and stack identity remain
intact. The existing Vercel project was also renamed to `moneythread`; its project ID and logical
Pulumi name remain unchanged. Supabase project identity is unchanged.

The 1Password vault was renamed to `MoneyThread`. Secret references and the credential dialog use
that vault name; item names and fields are unchanged. The old `op://MoneyFlow/` references failed
during secret resolution. Read-only inspection succeeded after updating the references.

Before any apply, run a refreshed preview with this corrected configuration. The GitHub provider
imports repository identity by name and ruleset identity by `repository:ruleset-id`; verify that
refresh follows the renamed existing objects. Stop if a preview proposes repository/ruleset
replacement or deletion, and review state-only identity reconciliation before proceeding. Resource
protection does not prevent an in-place repository rename. Verify Supabase's separate GitHub
connection and existing app/token repository scopes by repository identity; do not recreate projects
or broaden permissions merely because the repository slug changed.

## MoneyTag domain transition

The requested public domain is now `moneytag.me`. Domain inspection targets that hostname. The
existing protected `moneythread-apex` and `moneythread-www` resources retain their literal hostnames
and routing; separate protected `moneytag-apex` and `moneytag-www` resources stage the new hostname,
with `www.moneytag.me` redirecting to the apex. This avoids replacing or deleting the existing
protected attachments.

The configured application origin remains `https://moneythread.me` until MoneyTag DNS/TLS readiness
is verified. Inspect the new domain attachment before applying: if it already exists, import it
under the corresponding new logical resource name first. Do not reuse the MoneyThread import
manifest. Repository and Vercel project physical names remain `moneythread`, and the 1Password vault
remains `MoneyThread`; a public branding change does not rename these resources.
