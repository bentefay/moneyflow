import { z } from "zod";

import { production, readManagementJson } from "../../infra/production";
import { execCapture, type ExitCode } from "./exec";
import { resolveInfraSecrets } from "./infra";
import { migrationCliEnvironment } from "./infraDatabase";
import { historySchema } from "./infraMigrations";
import type { InfrastructureRequest } from "./infraRequest";

const commitSchema = z.string().regex(/^[a-f0-9]{40}$/);
export const releaseProjectSchema = z.object({
    id: z.literal(production.vercelProjectId),
    gitRepository: z.object({ type: z.string(), repo: z.string() }).nullable().optional(),
    targets: z
        .object({
            production: z
                .object({
                    id: z.string(),
                    url: z.string(),
                    readyState: z.string(),
                    alias: z.array(z.string()).optional(),
                    meta: z
                        .object({
                            githubCommitSha: commitSchema.optional(),
                            githubCommitRef: z.string().optional()
                        })
                        .optional()
                })
                .nullable()
                .optional()
        })
        .optional()
});

/** Only allowlisted release metadata leaves this function; raw responses may contain credentials. */
export const inspectRelease = async (request: InfrastructureRequest): Promise<ExitCode> => {
    const resolution = await resolveInfraSecrets(request);
    if (resolution.kind !== "resolved") return 1;
    const secrets = resolution.secrets.program;
    const inspections = [
        {
            label: "Supabase migration history",
            url: `https://api.supabase.com/v1/projects/${production.supabaseProjectRef}/database/migrations`,
            token: secrets.supabaseAccessToken,
            schema: historySchema
        },
        {
            label: "Vercel production deployment",
            url: `https://api.vercel.com/v9/projects/${production.vercelProjectId}?teamId=${production.vercelTeamId}`,
            token: secrets.vercelApiToken,
            schema: releaseProjectSchema
        }
    ];
    const results = await Promise.all(
        inspections.map(async (inspection) => {
            try {
                const parsed = inspection.schema.safeParse(
                    await readManagementJson(inspection.url, inspection.token)
                );
                if (!parsed.success) {
                    console.error(
                        `${inspection.label}: unexpected metadata shape; response withheld.`
                    );
                    return false;
                }
                console.log(inspection.label, JSON.stringify(parsed.data));
                return true;
            } catch {
                console.error(
                    `${inspection.label}: read failed; response and credentials withheld.`
                );
                return false;
            }
        })
    );
    return results.every(Boolean) ? 0 : 1;
};

const releasePullRequestSchema = (number: number, branch: string) =>
    z.object({
        number: z.literal(number),
        node_id: z.string().min(1),
        state: z.literal("open"),
        draft: z.boolean(),
        merged: z.literal(false),
        base: z.object({
            ref: z.literal("main"),
            repo: z.object({ full_name: z.literal("bentefay/moneytag") })
        }),
        head: z.object({
            sha: commitSchema,
            ref: z.literal(branch),
            repo: z.object({ full_name: z.literal("bentefay/moneytag") })
        })
    });

export const releasePullRequestTitle =
    "Manage production infrastructure with Pulumi and complete the first release setup";
export const releasePullRequestBody = `## Summary

\`\`\`text
GitHub main -> Vercel production -> Supabase
Pulumi -> project settings, credentials and branch rules
Declarative schemas -> baseline001 -> schema-drift checks
\`\`\`

Production uses dedicated credentials, Sydney functions and preview protection. Credential requests identify their caller and purpose. Supabase automatic production deployment is disabled; GitHub apps are restricted to this repository and user authorizations remain revoked.

## Evidence

- **Before:** production settings and historical database migrations required reconciliation.
  **After:** refreshed Pulumi preview reports 14 unchanged resources; hosted history001 and application catalog verified. The isolated reset passed 104 RLS assertions.
- Static checks and 148 CLI tests passed. Unit run: 4107 passed, 2 skipped, 1 timing failure; its isolated four-test retry passed.
- Browser run: 213 passed, 6 failed; all 50 tests in the affected accounts, automations and transactions specs passed on retry with one worker and retries disabled. Production application smoke follows merge.

## Merge Danger

**Door:** two-way

Application commits can be reverted. The separately authorized empty hosted database reset has already completed; reverting this PR does not restore its previous history.

**Blast Radius:** production

Merging main may deploy the application. Production smoke and deployment-SHA verification follow merge; infrastructure details are in infra/README.md.`;

const githubReleaseJson = async (
    token: string,
    endpoint: string,
    method: string,
    body?: unknown
): Promise<unknown> => {
    const response = await fetch(`https://api.github.com${endpoint}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2026-03-10"
        },
        body: body == null ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) throw new Error("GitHub release request failed");
    try {
        return await response.json();
    } catch {
        throw new Error("GitHub release response invalid");
    }
};

/** Fixed PR only; GitHub atomically refuses a merge if its head changes after preflight. */
export const mergeReviewedPullRequest = async (
    token: string,
    expectedHead: string,
    target = {
        number: 77,
        branch: "feat-production-deployment",
        title: releasePullRequestTitle,
        body: releasePullRequestBody
    }
): Promise<string> => {
    const pullRequestPath = `/repos/bentefay/moneytag/pulls/${target.number}`;
    const schema = releasePullRequestSchema(target.number, target.branch);
    if (!commitSchema.safeParse(expectedHead).success) throw new Error("Invalid reviewed head");
    const initial = schema.safeParse(await githubReleaseJson(token, pullRequestPath, "GET"));
    if (!initial.success || initial.data.head.sha !== expectedHead)
        throw new Error("Release preflight refused");
    await githubReleaseJson(token, pullRequestPath, "PATCH", {
        title: target.title,
        body: target.body
    });
    if (initial.data.draft) {
        const ready = z
            .object({
                data: z.object({
                    markPullRequestReadyForReview: z.object({
                        pullRequest: z.object({
                            id: z.literal(initial.data.node_id),
                            isDraft: z.literal(false)
                        })
                    })
                }),
                errors: z.undefined().optional()
            })
            .safeParse(
                await githubReleaseJson(token, "/graphql", "POST", {
                    query: "mutation Ready($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{id isDraft}}}",
                    variables: { id: initial.data.node_id }
                })
            );
        if (!ready.success) throw new Error("Ready transition failed");
    }
    const current = schema.safeParse(await githubReleaseJson(token, pullRequestPath, "GET"));
    if (!current.success || current.data.draft || current.data.head.sha !== expectedHead)
        throw new Error("Merge preflight refused");
    const merged = z.object({ merged: z.literal(true), sha: commitSchema }).safeParse(
        await githubReleaseJson(token, `${pullRequestPath}/merge`, "PUT", {
            sha: expectedHead,
            merge_method: "merge"
        })
    );
    if (!merged.success) throw new Error("Merge not confirmed");
    return merged.data.sha;
};

const originBranch = "fix-production-passkey-origin";
const originTitle = "Fix production passkey origin for moneyflowvault.vercel.app";
const originBody = `## Summary

Production passkey registration failed because the configured application origin used the old Vercel hostname. Set the canonical origin to https://moneyflowvault.vercel.app and add a regression assertion for that trust boundary.

Browser moneyflowvault.vercel.app -> configured origin -> trusted WebAuthn RP ID

## Evidence

- Browser reproduced a wrong-RP-ID SecurityError before the fix.
- The origin regression failed with the old hostname; all 14 focused infrastructure tests pass with the canonical hostname.
- Deployment verification and passkey smoke follow rollout.

## Merge Danger

**Door:** two-way

The configuration commit can be reverted. Passkeys registered on the old hostname require recovery or their original origin; they cannot be moved to a new relying-party domain.

**Blast Radius:** production

The production environment variable changes and the application must rebuild. Trust remains configuration-derived, never request-header-derived.`;

const releaseBranchPullRequest = async (
    token: string,
    expectedHead: string,
    target: { readonly branch: string; readonly title: string; readonly body: string }
): Promise<string> => {
    if (!commitSchema.safeParse(expectedHead).success) throw new Error("Invalid reviewed head");
    const branch = z
        .object({ object: z.object({ sha: z.literal(expectedHead) }) })
        .safeParse(
            await githubReleaseJson(
                token,
                `/repos/bentefay/moneytag/git/ref/heads/${target.branch}`,
                "GET"
            )
        );
    if (!branch.success) throw new Error("Release branch differs from reviewed head");
    const candidates = z
        .array(z.object({ number: z.number().int().positive() }))
        .safeParse(
            await githubReleaseJson(
                token,
                `/repos/bentefay/moneytag/pulls?state=open&base=main&head=bentefay:${target.branch}`,
                "GET"
            )
        );
    if (!candidates.success || candidates.data.length > 1)
        throw new Error("Unexpected release pull requests");
    const existing = candidates.data[0];
    const created =
        existing ??
        z.object({ number: z.number().int().positive() }).safeParse(
            await githubReleaseJson(token, "/repos/bentefay/moneytag/pulls", "POST", {
                title: target.title,
                body: target.body,
                head: target.branch,
                base: "main",
                draft: true
            })
        ).data;
    if (!created) throw new Error("Release PR creation not confirmed");
    return mergeReviewedPullRequest(token, expectedHead, {
        number: created.number,
        branch: target.branch,
        title: target.title,
        body: target.body
    });
};

const moneythreadBranch = "feat-moneythread-domain";
const moneythreadTitle = "Launch MoneyTag branding and moneytag.me production domain";
const moneythreadBody = `## Summary

\`\`\`text
moneytag.me -> MoneyTag on Vercel -> existing Supabase project
Pulumi -> custom domain + canonical WebAuthn origin
\`\`\`

Serve the application as MoneyTag at https://moneytag.me. Pulumi manages the custom domain and canonical production origin, which also defines the WebAuthn relying-party ID. Stable resource IDs and storage identifiers remain unchanged; project display names use MoneyTag.

## Evidence

- **Before:** MoneyFlow branding and a Vercel subdomain; no guarded MoneyTag release command.
  **After:** MoneyTag branding and Pulumi-managed moneytag.me configuration; 25 focused release tests pass, including wrong-SHA, wrong-branch and duplicate-PR rejection.
- App, CLI and infrastructure type checking, lint and formatting passed; 190 CLI tests passed.
- Full unit run: 4,108 passed, two skipped, one performance timing failure; all four performance tests passed in isolation.
- Full browser run: 218 passed, one passkey-cancellation timeout; all 12 passkey tests passed in isolation.
- moneytag.me responds over valid HTTPS. Exact deployment SHA and live-domain passkey registration/unlock are checked after release.

## Merge Danger

**Door:** two-way

The application/configuration change can be reverted. Passkeys are scoped to their original relying-party domain; users recover with their phrase and register a new passkey on moneytag.me.

**Blast Radius:** production

Merging main deploys the application. DNS and custom-domain readiness must be verified separately; this command does not change DNS or apply Pulumi.`;

export const releaseOriginPullRequest = (token: string, expectedHead: string): Promise<string> =>
    releaseBranchPullRequest(token, expectedHead, {
        branch: originBranch,
        title: originTitle,
        body: originBody
    });

export const releaseMoneythreadPullRequest = (
    token: string,
    expectedHead: string
): Promise<string> =>
    releaseBranchPullRequest(token, expectedHead, {
        branch: moneythreadBranch,
        title: moneythreadTitle,
        body: moneythreadBody
    });

export const releasePullRequest = async (
    request: InfrastructureRequest,
    expectedHead: string,
    release: "production" | "origin" | "moneythread" = "production"
): Promise<ExitCode> => {
    try {
        if (!commitSchema.safeParse(expectedHead).success) throw new Error("Invalid reviewed head");
        const gitOptions = {
            captureStderr: true,
            removeVariables: [...migrationCliEnvironment("").removeVariables, "PGPASSWORD"]
        };
        const head = await execCapture("git", ["rev-parse", "HEAD"], gitOptions);
        const status = await execCapture("git", ["status", "--porcelain"], gitOptions);
        if (
            head.code !== 0 ||
            status.code !== 0 ||
            head.stdout.trim() !== expectedHead ||
            status.stdout.trim() !== ""
        )
            throw new Error("Checkout is not reviewed clean HEAD");
        const releaseBranch = release === "origin" ? originBranch : moneythreadBranch;
        if (release !== "production") {
            const branch = await execCapture("git", ["branch", "--show-current"], gitOptions);
            if (branch.code !== 0 || branch.stdout.trim() !== releaseBranch)
                throw new Error("Wrong release branch");
        }
        const resolution = await resolveInfraSecrets(request);
        if (resolution.kind !== "resolved") return 1;
        const merge =
            release === "origin"
                ? releaseOriginPullRequest
                : release === "moneythread"
                  ? releaseMoneythreadPullRequest
                  : mergeReviewedPullRequest;
        const sha = await merge(resolution.secrets.program.githubToken, expectedHead);
        console.log(
            JSON.stringify({
                repository: "bentefay/moneytag",
                release: release === "production" ? "PR77" : releaseBranch,
                merged: true,
                sha
            })
        );
        return 0;
    } catch {
        console.error(
            "Release stopped; diagnostics withheld. Inspect the release PR before retrying; metadata or draft status may already have changed."
        );
        return 1;
    }
};
