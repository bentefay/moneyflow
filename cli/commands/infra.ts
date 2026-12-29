import type { InferValue } from "@optique/core";
import {
    command,
    constant,
    message,
    object,
    option,
    optional,
    passThrough,
    string
} from "@optique/core";

import {
    createInfrastructureRequest,
    requestIdPattern,
    requestTextPattern
} from "../lib/infraRequest";

export const infraCommand = command(
    "infra",
    object({
        command: constant("infra"),
        requestId: optional(
            option("--request-id", string({ pattern: requestIdPattern }), {
                description: message`ID to match with the token dialog; put before the command`
            })
        ),
        requester: optional(
            option("--requester", string({ pattern: requestTextPattern }), {
                description: message`Caller label, not authenticated identity; put before the command`
            })
        ),
        reason: optional(
            option("--reason", string({ pattern: requestTextPattern }), {
                description: message`Why this credential request is needed; put before the command`
            })
        ),
        args: passThrough({ format: "greedy", description: message`Arguments for pulumi` })
    }),
    {
        description: message`Runs Pulumi, or annotate-secrets, using a 1Password service account`
    }
);

export const infra = async ({
    args,
    requestId,
    requester,
    reason
}: InferValue<typeof infraCommand>) => {
    // Greedy passthrough captures --help; wrapper help must never request credentials.
    if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
        console.log(
            [
                "Usage: run infra [request options] <pulumi arguments | inspect-production | inspect-release | inspect-domains | inspect-vault-metadata | release-pr HEAD | release-origin-pr HEAD | release-moneythread-pr HEAD | inspect-migrations | reset-migrations | annotate-secrets>",
                "",
                "Request options must precede the command:",
                "  --request-id ID    Match this ID with the token dialog and chat announcement",
                "  --requester LABEL Caller-supplied attribution, not authenticated identity",
                "  --reason TEXT     Why credentials are needed for this operation",
                "",
                "Omitted metadata gets a generated ID, an unspecified-caller label and an operation-derived reason.",
                "Never put tokens or secret values in request metadata."
            ].join("\n")
        );
        return 0;
    }
    const prepared = createInfrastructureRequest(args, { requestId, requester, reason });
    if (prepared.kind === "invalid") {
        console.error(
            "run infra: request metadata must be bounded, nonempty plain text without markup or control characters."
        );
        return 1;
    }
    const request = prepared.request;
    if (
        args[0] === "release-pr" ||
        args[0] === "release-origin-pr" ||
        args[0] === "release-moneythread-pr"
    ) {
        if (args.length !== 2 || args[1] == null) return 1;
        return (await import("../lib/infraRelease")).releasePullRequest(
            request,
            args[1],
            args[0] === "release-origin-pr"
                ? "origin"
                : args[0] === "release-moneythread-pr"
                  ? "moneythread"
                  : "production"
        );
    }
    if (args[0] === "inspect-vault-metadata") {
        if (args.length !== 1) return 1;
        return (await import("../lib/infraVaultMetadata")).inspectVaultMetadata(request);
    }
    if (args[0] === "inspect-domains") {
        if (args.length !== 1) return 1;
        return (await import("../lib/infraDomains")).inspectDomains(request);
    }
    if (args[0] === "inspect-release") {
        if (args.length !== 1) return 1;
        return (await import("../lib/infraRelease")).inspectRelease(request);
    }
    if (args[0] === "reset-migrations") {
        if (args.length !== 1) return 1;
        return (await import("../lib/infraMigrationReset")).resetProductionMigrations(request);
    }
    if (args[0] === "inspect-migrations") {
        if (args.length !== 1) return 1;
        return (await import("../lib/infraMigrations")).inspectMigrations(request);
    }
    if (args[0] === "inspect-production") {
        if (args.length !== 1) return 1;
        return (await import("../lib/infraInspect")).inspectProduction(request);
    }
    if (args[0] === "annotate-secrets") {
        if (args.length !== 1 && !(args.length === 2 && args[1] === "supabase")) return 1;
        return (await import("../lib/infraNotes")).annotateInfraSecrets(
            request,
            args[1] === "supabase" ? "supabase" : undefined
        );
    }
    return (await import("../lib/infra")).runPulumi(args, request);
};
