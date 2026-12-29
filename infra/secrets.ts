/**
 * Which 1Password secrets `run infra` resolves, and the file it hands the program's share to.
 *
 * Shared by `cli/lib/infra.ts`, which resolves the references, and `index.ts`, which reads the
 * result. Kept free of Pulumi and Bun APIs so the CLI's vitest suite can test it under Node.
 */

/** Secrets Pulumi's engine needs before the program runs: the backend login and the passphrase. */
export const engineSecretReferences = {
    pulumiAccessToken: "op://MoneyTag/MoneyTag Pulumi/credential",
    pulumiPassphrase: "op://MoneyTag/MoneyTag Pulumi Passphrase/password"
} as const;

/** The database administration token stays out of the Pulumi program's secret file. */
export const administrationItem = "MoneyTag Supabase Database Administration";
export const administrationTokenReference = `op://MoneyTag/${administrationItem}/credential`;

export const pulumiSupabaseItem = "MoneyTag Supabase for Pulumi";

/** Secrets only the program uses. Each provider receives just its own token. */
export const programSecretReferences = {
    githubToken: "op://MoneyTag/MoneyTag GitHub/credential",
    vercelApiToken: "op://MoneyTag/MoneyTag Vercel/credential",
    supabaseAccessToken: `op://MoneyTag/${pulumiSupabaseItem}/credential`,
    supabaseDatabasePassword: "op://MoneyTag/MoneyTag Supabase DB password/password"
} as const;

export type ProgramSecretName = keyof typeof programSecretReferences;

export type ProgramSecrets = Readonly<Record<ProgramSecretName, string>>;

/** Names the short-lived file holding {@link ProgramSecrets}. The variable holds a path, not a secret. */
export const programSecretsFileVariable = "MONEYFLOW_INFRA_SECRETS_FILE";

function isProgramSecretName(name: string): name is ProgramSecretName {
    return Object.hasOwn(programSecretReferences, name);
}

const programSecretNames: readonly ProgramSecretName[] =
    Object.keys(programSecretReferences).filter(isProgramSecretName);

export type ParsedProgramSecrets =
    | { readonly kind: "ok"; readonly secrets: ProgramSecrets }
    | { readonly kind: "invalid"; readonly reason: string };

/** Checks the secrets file's contents, naming what is wrong without ever echoing a value. */
export function parseProgramSecrets(contents: string): ParsedProgramSecrets {
    const parsed = (() => {
        try {
            const value: unknown = JSON.parse(contents);
            return value;
        } catch {
            return undefined;
        }
    })();
    if (typeof parsed !== "object" || parsed == null || Array.isArray(parsed)) {
        return { kind: "invalid", reason: "the secrets file is not a JSON object" };
    }
    const entries = new Map<string, unknown>(Object.entries(parsed));
    const valueOf = (name: ProgramSecretName): string | undefined => {
        const value = entries.get(name);
        return typeof value === "string" && value.length > 0 ? value : undefined;
    };
    const missing = programSecretNames.filter((name) => valueOf(name) == null);
    const githubToken = valueOf("githubToken");
    const vercelApiToken = valueOf("vercelApiToken");
    const supabaseAccessToken = valueOf("supabaseAccessToken");
    const supabaseDatabasePassword = valueOf("supabaseDatabasePassword");
    if (
        githubToken == null ||
        vercelApiToken == null ||
        supabaseAccessToken == null ||
        supabaseDatabasePassword == null
    ) {
        return { kind: "invalid", reason: `missing or empty: ${missing.join(", ")}` };
    }
    return {
        kind: "ok",
        secrets: { githubToken, vercelApiToken, supabaseAccessToken, supabaseDatabasePassword }
    };
}
