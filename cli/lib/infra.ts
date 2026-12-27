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
import { repoRoot } from "./paths";
import { askForSecret } from "./secretPrompt";

const infraRoot = path.join(repoRoot, "infra");

const pulumiCloudUrl = "https://api.pulumi.com";

const serviceAccountTokenVariable = "OP_SERVICE_ACCOUNT_TOKEN";

/**
 * Credentials Pulumi must not inherit from the caller's shell: the service account token, which can
 * read the whole MoneyFlow vault, and anything that would override the values resolved here.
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
const resolveSecrets = async (): Promise<Resolution> => {
    const fromEnvironment = process.env[serviceAccountTokenVariable];
    const answer =
        fromEnvironment != null && fromEnvironment.length > 0
            ? { kind: "entered" as const, secret: fromEnvironment }
            : await askForSecret({
                  title: "MoneyFlow infrastructure",
                  text: "Paste the MoneyFlow 1Password service account token.\nIt is used once to read the MoneyFlow vault and is never stored."
              });
    if (answer.kind === "cancelled") return { kind: "stopped", reason: "the prompt was cancelled" };
    if (answer.kind === "failed") {
        return { kind: "stopped", reason: `the token prompt failed: ${answer.reason}` };
    }

    try {
        const { createClient } = await import("@1password/sdk");
        const client = await createClient({
            auth: answer.secret,
            integrationName: "moneyflow-infra",
            integrationVersion: "1.0.0"
        });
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
        return {
            kind: "stopped",
            reason: `1Password could not resolve the secrets: ${error instanceof Error ? error.message : String(error)}`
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
export const runPulumi = async (args: readonly string[]): Promise<ExitCode> => {
    const resolution = await resolveSecrets();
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
