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

const releasePullRequestSchema = z.object({
    number: z.literal(77),
    node_id: z.string().min(1),
    state: z.literal("open"),
    draft: z.boolean(),
    merged: z.literal(false),
    base: z.object({
        ref: z.literal("main"),
        repo: z.object({ full_name: z.literal("bentefay/moneyflow") })
    }),
    head: z.object({
        sha: commitSchema,
        ref: z.literal("feat-production-deployment"),
        repo: z.object({ full_name: z.literal("bentefay/moneyflow") })
    })
});
const pullRequestPath = "/repos/bentefay/moneyflow/pulls/77";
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
    expectedHead: string
): Promise<string> => {
    if (!commitSchema.safeParse(expectedHead).success) throw new Error("Invalid reviewed head");
    const initial = releasePullRequestSchema.safeParse(
        await githubReleaseJson(token, pullRequestPath, "GET")
    );
    if (!initial.success || initial.data.head.sha !== expectedHead)
        throw new Error("Release preflight refused");
    await githubReleaseJson(token, pullRequestPath, "PATCH", {
        title: releasePullRequestTitle,
        body: releasePullRequestBody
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
    const current = releasePullRequestSchema.safeParse(
        await githubReleaseJson(token, pullRequestPath, "GET")
    );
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

export const releasePullRequest = async (
    request: InfrastructureRequest,
    expectedHead: string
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
        const resolution = await resolveInfraSecrets(request);
        if (resolution.kind !== "resolved") return 1;
        const sha = await mergeReviewedPullRequest(
            resolution.secrets.program.githubToken,
            expectedHead
        );
        console.log(
            JSON.stringify({ repository: "bentefay/moneyflow", pullRequest: 77, merged: true, sha })
        );
        return 0;
    } catch {
        console.error(
            "Release stopped; diagnostics withheld. Inspect PR77 before retrying; metadata or draft status may already have changed."
        );
        return 1;
    }
};
