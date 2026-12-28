import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
    engineSecretReferences,
    programSecretReferences,
    programSecretsFileVariable
} from "../../infra/secrets";
import type { ExitCode } from "./exec";
import { exec } from "./exec";
import type { InfrastructureRequest } from "./infraRequest";
import { obtainInfrastructureToken } from "./infraRequest";
import { repoRoot } from "./paths";

const infraRoot = path.join(repoRoot, "infra");

const pulumiCloudUrl = "https://api.pulumi.com";

const serviceAccountTokenVariable = "OP_SERVICE_ACCOUNT_TOKEN";

/**
 * Credentials Pulumi must not inherit from the caller's shell: the service account token, which can
 * read the whole MoneyThread vault, and anything that would override the values resolved here.
 */
const inheritedCredentialVariables = [
    serviceAccountTokenVariable,
    "PULUMI_ACCESS_TOKEN",
    "PULUMI_CONFIG_PASSPHRASE",
    "GITHUB_TOKEN",
    "VERCEL_API_TOKEN",
    "SUPABASE_ACCESS_TOKEN"
] as const;

type ResolvedSecrets = {
    readonly engine: Readonly<Record<keyof typeof engineSecretReferences, string>>;
    readonly program: Readonly<Record<keyof typeof programSecretReferences, string>>;
};

type Resolution =
    | { readonly kind: "resolved"; readonly secrets: ResolvedSecrets }
    | { readonly kind: "stopped"; readonly reason: string };

/**
 * Gets the MoneyFlow service account token from the environment or a desktop dialog, and uses it
 * to resolve every secret. The token never leaves this function, so it is unreachable before
 * Pulumi starts.
 */
export const resolveInfraSecrets = async (request: InfrastructureRequest): Promise<Resolution> => {
    const answer = await obtainInfrastructureToken(request);
    if (answer.kind === "cancelled") return { kind: "stopped", reason: "the prompt was cancelled" };
    if (answer.kind === "failed") {
        const reason =
            answer.reason === "the dialog timed out" || answer.reason === "nothing was entered"
                ? answer.reason
                : "dialog unavailable or unsuccessful; details withheld";
        return { kind: "stopped", reason: `the token prompt failed: ${reason}` };
    }

    const sdk = await import("@1password/sdk").catch(() => undefined);
    if (sdk == null)
        return { kind: "stopped", reason: "1Password SDK loading failed; details withheld" };
    let phase = "client initialization";
    try {
        const client = await sdk.createClient({
            auth: answer.secret,
            integrationName: "moneyflow-infra",
            integrationVersion: "1.0.0"
        });
        phase = "secret resolution";
        const resolve = (reference: string): Promise<string> => client.secrets.resolve(reference);
        const [
            pulumiAccessToken,
            pulumiPassphrase,
            githubToken,
            vercelApiToken,
            supabaseAccessToken,
            supabaseDatabasePassword
        ] = await Promise.all([
            resolve(engineSecretReferences.pulumiAccessToken),
            resolve(engineSecretReferences.pulumiPassphrase),
            resolve(programSecretReferences.githubToken),
            resolve(programSecretReferences.vercelApiToken),
            resolve(programSecretReferences.supabaseAccessToken),
            resolve(programSecretReferences.supabaseDatabasePassword)
        ]);
        return {
            kind: "resolved",
            secrets: {
                engine: { pulumiAccessToken, pulumiPassphrase },
                program: {
                    githubToken,
                    vercelApiToken,
                    supabaseAccessToken,
                    supabaseDatabasePassword
                }
            }
        };
    } catch (error) {
        // This SDK preserves only these three typed errors; all other codes become plain Error.
        // Never infer permission/network failures by parsing messages that may contain secrets.
        const category =
            error instanceof sdk.AuthExpiredError
                ? "authentication expired"
                : error instanceof sdk.RateLimitExceededError
                  ? "rate limit exceeded"
                  : error instanceof sdk.DesktopSessionExpiredError
                    ? "desktop session expired"
                    : "unclassified SDK failure; authentication, access and network cause unavailable";
        return {
            kind: "stopped",
            reason: `1Password ${phase} failed: ${category}; details withheld`
        };
    }
};

/**
 * A private directory for files Pulumi reads during one run. `XDG_RUNTIME_DIR` is RAM-backed and
 * private to the user, so nothing reaches disk and a crash leaves nothing after logout.
 */
const privateTemporaryRoot = (): string => process.env.XDG_RUNTIME_DIR ?? tmpdir();

const writePrivateFile = (file: string, contents: string): Promise<void> =>
    writeFile(file, contents, { mode: 0o600, flag: "wx" });

/**
 * Runs pulumi in `infra/` with no secret in its environment. A one-second `pulumi login` writes
 * the Pulumi Cloud login into a private directory, so the run itself reads it from there. The
 * passphrase and the program's secrets are files in that directory too, and the directory is
 * removed when pulumi exits.
 */
export const runPulumi = async (
    args: readonly string[],
    request: InfrastructureRequest
): Promise<ExitCode> => {
    const resolution = await resolveInfraSecrets(request);
    if (resolution.kind === "stopped") {
        console.error(`run infra: stopped because ${resolution.reason}.`);
        return 1;
    }
    const { engine, program } = resolution.secrets;

    const directory = await mkdtemp(path.join(privateTemporaryRoot(), "moneyflow-pulumi-"));
    try {
        const passphraseFile = path.join(directory, "passphrase");
        const programSecretsFile = path.join(directory, "program-secrets.json");
        // Pulumi writes its own credentials.json, so this never depends on its file format.
        const loginCode = await exec("pulumi", ["login", pulumiCloudUrl], {
            env: {
                PULUMI_CREDENTIALS_PATH: directory,
                PULUMI_ACCESS_TOKEN: engine.pulumiAccessToken
            },
            removeVariables: inheritedCredentialVariables
        });
        if (loginCode !== 0) return loginCode;
        await writePrivateFile(passphraseFile, engine.pulumiPassphrase);
        await writePrivateFile(programSecretsFile, JSON.stringify(program));

        return await exec("pulumi", ["--cwd", infraRoot, ...args], {
            env: {
                PULUMI_CREDENTIALS_PATH: directory,
                PULUMI_CONFIG_PASSPHRASE_FILE: passphraseFile,
                [programSecretsFileVariable]: programSecretsFile
            },
            removeVariables: inheritedCredentialVariables
        });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
};
