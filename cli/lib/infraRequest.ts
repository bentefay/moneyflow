import { randomUUID } from "node:crypto";

import { z } from "zod";

import { repoRoot } from "./paths";
import type { SecretPrompt, SecretPromptResult } from "./secretPrompt";
import { askForSecret } from "./secretPrompt";

export const requestIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$(?![\s\S])/;
export const requestTextPattern = /^(?!.*[<>&])(?=.*\S)[\x20-\x7E]{1,240}$(?![\s\S])/;

const requestMetadataSchema = z.object({
    requestId: z.string().regex(requestIdPattern).brand<"InfrastructureRequestId">(),
    requester: z.string().regex(requestTextPattern),
    reason: z.string().regex(requestTextPattern)
});

export interface InfrastructureRequestOptions {
    readonly requestId?: string;
    readonly requester?: string;
    readonly reason?: string;
}

export interface InfrastructureRequest {
    readonly metadata: z.infer<typeof requestMetadataSchema>;
    readonly command: string;
    readonly effect: string;
    readonly vaultAccess: "read" | "write-notes";
}

const displayedFlags = new Set([
    "--diff",
    "--non-interactive",
    "--yes",
    "-y",
    "--refresh",
    "--preview-only",
    "--generate-code=false",
    "--protect=false",
    "--suppress-outputs"
]);
const displayedCommands = new Set([
    "preview",
    "up",
    "import",
    "refresh",
    "destroy",
    "config",
    "stack",
    "inspect-production",
    "inspect-release",
    "inspect-domains",
    "inspect-vault-metadata",
    "release-pr",
    "release-origin-pr",
    "release-moneythread-pr",
    "inspect-migrations",
    "reset-migrations",
    "annotate-secrets"
]);
const safeStackPattern = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,79}$(?![\s\S])/;

/** Only allowlisted arguments are displayed: config values and arbitrary passthrough may be secrets. */
export const summarizeInfrastructureCommand = (args: readonly string[]): string => {
    const command = args[0];
    if (command == null) return "run infra (no command)";
    if (!displayedCommands.has(command)) return "run infra [command and arguments omitted]";
    if (["config", "stack"].includes(command)) return `run infra ${command} [arguments omitted]`;
    const tokens = args.slice(1).map((argument, index) => {
        const previous = args[index];
        if (
            ["release-pr", "release-origin-pr", "release-moneythread-pr"].includes(command) &&
            index === 0 &&
            /^[a-f0-9]{40}$/.test(argument)
        )
            return argument;
        if (displayedFlags.has(argument)) return argument;
        if (argument === "--stack" || argument === "-s") return argument;
        if ((previous === "--stack" || previous === "-s") && safeStackPattern.test(argument))
            return argument;
        if (argument.startsWith("--stack=") && safeStackPattern.test(argument.slice(8)))
            return argument;
        return "[argument omitted]";
    });
    return ["run infra", command, ...tokens].join(" ");
};

const commandEffect = (args: readonly string[]): string => {
    switch (args[0]) {
        case "release-moneythread-pr":
            return "Create or update the fixed MoneyThread release branch PR, mark ready and merge the reviewed SHA into main; this may deploy production.";
        case "release-origin-pr":
            return "Create or update the fixed origin-fix branch PR, mark ready and merge the reviewed SHA into main; this may deploy production.";
        case "release-pr":
            return "Update PR77, mark it ready, and merge its reviewed commit into main; this may trigger production deployment.";
        case "inspect-vault-metadata":
            return "Read sanitized metadata for all active MoneyTag vault items; exclude credentials; no writes or provider access.";
        case "inspect-domains":
            return "Read MoneyTag domain ownership, DNS configuration and project attachment; no production changes.";
        case "inspect-release":
            return "Read Vercel production deployment metadata and Supabase migration history; no production changes.";
        case "inspect-production":
            return "Read production metadata; no production changes.";
        case "inspect-migrations":
            return "Read production schema fingerprints, migration history and aggregate counts; no production changes.";
        case "reset-migrations":
            return "Discard production application database contents and apply baseline001 without seed data; retain the Supabase project.";
        case "annotate-secrets":
            return "Update six item titles and audited notes plus four nonsecret token-name labels; preserve credentials.";
        case "preview":
            return "Preview infrastructure changes; no production changes are applied.";
        case "import":
            return args.includes("--preview-only")
                ? "Preview adoption of existing resources into Pulumi state; no state or production changes."
                : "Adopt existing resources into Pulumi state; no live resource settings are changed.";
        case "up":
            return "Apply infrastructure changes to the selected stack; this can change production.";
        case "destroy":
            return "Delete infrastructure in the selected stack; this can delete production resources.";
        case "refresh":
            return "Read live resources and update Pulumi state; no live resource settings are changed.";
        default:
            return "Run the displayed Pulumi operation; it may change state or production.";
    }
};

export const createInfrastructureRequest = (
    args: readonly string[],
    options: InfrastructureRequestOptions
):
    | { readonly kind: "ready"; readonly request: InfrastructureRequest }
    | { readonly kind: "invalid" } => {
    const effect = commandEffect(args);
    const metadata = requestMetadataSchema.safeParse({
        requestId: options.requestId ?? randomUUID(),
        requester: options.requester ?? "Local CLI caller (not specified)",
        reason: options.reason ?? effect
    });
    if (!metadata.success) return { kind: "invalid" };
    return {
        kind: "ready",
        request: {
            metadata: metadata.data,
            command: summarizeInfrastructureCommand(args),
            effect,
            vaultAccess: args[0] === "annotate-secrets" ? "write-notes" : "read"
        }
    };
};

export const infrastructureRequestPrompt = (request: InfrastructureRequest): SecretPrompt => ({
    title: `MoneyTag infrastructure | ${request.metadata.requestId}`,
    text: [
        `Request ID: ${request.metadata.requestId}`,
        `Requester: ${request.metadata.requester}`,
        "Requester is caller-supplied, not authenticated. Match this ID with the chat or terminal request.",
        "",
        `Why: ${request.metadata.reason}`,
        `Command: ${request.command}`,
        `Effect: ${request.effect}`,
        `1Password: ${request.command === "run infra inspect-vault-metadata" ? "Read sanitized item metadata only; no credential output or writes." : request.vaultAccess === "read" ? "Read six credentials from the MoneyTag vault." : "Update six item titles/notes and four nonsecret token-name labels; preserve credentials."}`,
        `Checkout: ${repoRoot}`,
        `Process: ${process.pid}`,
        "",
        `Paste the MoneyTag service-account token with ${request.vaultAccess === "read" ? "read" : "write"} access.`,
        "Cancel if the ID or purpose does not match your request."
    ].join("\n")
});

export const obtainInfrastructureToken = async (
    request: InfrastructureRequest
): Promise<SecretPromptResult> => {
    const prompt = infrastructureRequestPrompt(request);
    console.error(prompt.text);
    const token = process.env.OP_SERVICE_ACCOUNT_TOKEN;
    if (request.vaultAccess === "read" && token != null && token.length > 0) {
        console.error(
            `Request ${request.metadata.requestId}: using OP_SERVICE_ACCOUNT_TOKEN; no dialog opened.`
        );
        return { kind: "entered", secret: token };
    }
    return askForSecret(prompt);
};
