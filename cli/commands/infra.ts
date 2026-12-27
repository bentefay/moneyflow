import type { InferValue } from "@optique/core";
import { command, constant, message, object, passThrough } from "@optique/core";

export const infraCommand = command(
    "infra",
    object({
        command: constant("infra"),
        args: passThrough({ format: "greedy", description: message`Arguments for pulumi` })
    }),
    {
        description: message`Runs Pulumi, or annotate-secrets, using a 1Password service account`
    }
);

export const infra = async ({ args }: InferValue<typeof infraCommand>) => {
    if (args[0] === "annotate-secrets") {
        if (args.length !== 1) return 1;
        return (await import("../lib/infraNotes")).annotateInfraSecrets();
    }
    return (await import("../lib/infra")).runPulumi(args);
};
