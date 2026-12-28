/**
 * MoneyFlow production infrastructure: the GitHub repository, the Vercel project and the Supabase
 * project. Run through `run infra <pulumi command>`, which resolves the secrets from 1Password.
 *
 * All three existed before Pulumi and were imported, so every resource is protected: Pulumi refuses
 * to delete or replace it until `protect` is removed in a reviewed change.
 */
import { readFileSync } from "node:fs";

import * as github from "@pulumi/github";
import * as pulumi from "@pulumi/pulumi";
import * as supabase from "@pulumi/supabase";
import * as vercel from "@pulumi/vercel";

import { production, readProductionJwtSecret, requirePublishableKey } from "./production";
import type { ProgramSecrets } from "./secrets";
import { parseProgramSecrets, programSecretsFileVariable } from "./secrets";

/**
 * Reads the secrets `run infra` resolved, so none of them is in an environment variable that every
 * provider plugin would inherit. The file is left in place because `pulumi up` runs the program
 * twice, once to preview and once to apply; `run infra` deletes its private directory on exit.
 */
function readProgramSecrets(): ProgramSecrets {
    const file = process.env[programSecretsFileVariable];
    if (file == null || file.length === 0) {
        throw new Error(
            `${programSecretsFileVariable} is not set. Run Pulumi through \`run infra\`.`
        );
    }
    const parsed = parseProgramSecrets(readFileSync(file, "utf8"));
    if (parsed.kind === "invalid")
        throw new Error(`run infra secrets are invalid: ${parsed.reason}`);
    return parsed.secrets;
}

const secrets = readProgramSecrets();

/**
 * Explicit providers, so each plugin receives only its own token. Pulumi keeps provider inputs in
 * state, and these are secrets, so they are stored encrypted with the stack passphrase.
 */
const githubProvider = new github.Provider("github", {
    owner: "bentefay",
    token: pulumi.secret(secrets.githubToken)
});
const vercelProvider = new vercel.Provider("vercel", {
    apiToken: pulumi.secret(secrets.vercelApiToken)
});
const supabaseProvider = new supabase.Provider("supabase", {
    accessToken: pulumi.secret(secrets.supabaseAccessToken)
});

export const repository = new github.Repository(
    "moneyflow",
    {
        name: "moneythread",
        description: "A web app to help you understand where your money is going.",
        homepageUrl: "https://moneythread.me",
        visibility: "public",
        defaultBranch: "main",
        allowForking: true,
        hasIssues: true,
        hasProjects: true,
        vulnerabilityAlerts: true,
        securityAndAnalysis: {
            secretScanning: { status: "disabled" },
            secretScanningPushProtection: { status: "disabled" }
        }
    },
    { provider: githubProvider, protect: true }
);

export const vercelProject = new vercel.Project(
    "moneyflow",
    {
        name: "moneythread",
        teamId: production.vercelTeamId,
        framework: "nextjs",
        nodeVersion: "24.x",
        gitRepository: { type: "github", repo: "bentefay/moneythread", productionBranch: "main" },
        gitForkProtection: true,
        autoAssignCustomDomains: true,
        automaticallyExposeSystemEnvironmentVariables: true,
        prioritiseProductionBuilds: true,
        buildMachineType: "basic",
        oidcTokenConfig: { issuerMode: "team" },
        installCommand: "bun install --frozen-lockfile",
        resourceConfig: { fluid: true, functionDefaultRegions: ["syd1"] },
        vercelAuthentication: { deploymentType: "only_preview_deployments" }
    },
    { provider: vercelProvider, protect: true }
);

// Preserve existing protected attachments while the new domain is provisioned.
const previousPublicDomain = new vercel.ProjectDomain(
    "moneythread-apex",
    {
        domain: "moneythread.me",
        projectId: vercelProject.id,
        teamId: production.vercelTeamId,
        waitForReady: false
    },
    { provider: vercelProvider, protect: true }
);
new vercel.ProjectDomain(
    "moneythread-www",
    {
        domain: "www.moneythread.me",
        projectId: vercelProject.id,
        teamId: production.vercelTeamId,
        redirect: previousPublicDomain.domain,
        redirectStatusCode: 308,
        waitForReady: false
    },
    { provider: vercelProvider, protect: true }
);

// Attach before switching the canonical origin; DNS/TLS readiness is verified separately.
const publicDomain = new vercel.ProjectDomain(
    "moneytag-apex",
    {
        domain: production.publicDomain,
        projectId: vercelProject.id,
        teamId: production.vercelTeamId,
        waitForReady: false
    },
    { provider: vercelProvider, protect: true }
);
new vercel.ProjectDomain(
    "moneytag-www",
    {
        domain: `www.${production.publicDomain}`,
        projectId: vercelProject.id,
        teamId: production.vercelTeamId,
        redirect: publicDomain.domain,
        redirectStatusCode: 308,
        waitForReady: false
    },
    { provider: vercelProvider, protect: true }
);

export const supabaseProject = new supabase.Project(
    "moneyflow",
    {
        name: "moneyflow",
        organizationId: "ivarzkjjdqmqxukfyakl",
        region: "ap-southeast-2",
        legacyApiKeysEnabled: true,
        // Owned here so it is known: generated by 1Password, set through Supabase's in-place
        // password API, and kept in state encrypted with the stack passphrase.
        databasePassword: pulumi.secret(secrets.supabaseDatabasePassword)
    },
    { provider: supabaseProvider, protect: true }
);

const applicationSecretKey = new supabase.Apikey(
    "vercel-production",
    {
        projectRef: supabaseProject.id,
        // Supabase provider 1.11.0 ignores description on create and reads it back as null.
        name: "vercel_production"
    },
    { provider: supabaseProvider }
);

// The data source contains privileged keys as well as the public key. Keep its entire result
// secret until selecting the intentionally public browser credential.
// Creating the custom key also ensures a default publishable key exists on older projects.
const projectKeys = pulumi.secret(
    supabase.getApikeysOutput(
        { projectRef: supabaseProject.id },
        { provider: supabaseProvider, dependsOn: [applicationSecretKey] }
    )
);
const publishableKey = pulumi.unsecret(projectKeys.publishableKey.apply(requirePublishableKey));
const realtimeSigningSecret = pulumi.secret(readProductionJwtSecret(secrets.supabaseAccessToken));

const productionVariables = [
    {
        name: "production-supabase-url",
        key: "NEXT_PUBLIC_SUPABASE_URL",
        value: pulumi.interpolate`https://${supabaseProject.id}.supabase.co`,
        sensitive: false,
        visibility: "config"
    },
    {
        name: "production-supabase-publishable-key",
        key: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        value: publishableKey,
        sensitive: false,
        visibility: "config"
    },
    {
        name: "production-supabase-secret-key",
        key: "SUPABASE_SECRET_KEY",
        value: pulumi.secret(applicationSecretKey.apiKey),
        sensitive: true,
        visibility: "secret"
    },
    {
        name: "production-supabase-jwt-secret",
        key: "SUPABASE_JWT_SECRET",
        value: realtimeSigningSecret,
        sensitive: true,
        visibility: "secret"
    },
    {
        name: "production-app-origin",
        key: "NEXT_PUBLIC_APP_ORIGIN",
        value: production.appOrigin,
        sensitive: false,
        visibility: "config"
    }
] as const;

for (const { name, ...variable } of productionVariables) {
    new vercel.ProjectEnvironmentVariable(
        name,
        {
            ...variable,
            projectId: vercelProject.id,
            teamId: production.vercelTeamId,
            targets: ["production"]
        },
        { provider: vercelProvider }
    );
}

new github.RepositoryRuleset(
    "main",
    {
        name: "main",
        repository: repository.name,
        target: "branch",
        enforcement: "active",
        conditions: { refName: { includes: ["refs/heads/main"], excludes: [] } },
        // The personal repository owner is its administrator. GitHub's built-in admin role is 5.
        bypassActors: [{ actorType: "RepositoryRole", actorId: 5, bypassMode: "always" }],
        rules: {
            deletion: true,
            nonFastForward: true,
            pullRequest: { requiredApprovingReviewCount: 0 }
        }
    },
    { provider: githubProvider }
);
