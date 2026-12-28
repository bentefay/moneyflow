import { z } from "zod";

import { production } from "../../infra/production";

const poolerSchema = z.array(
    z.object({
        database_type: z.string(),
        connection_string: z.string()
    })
);

export const passwordlessPoolerUrl = (input: unknown): string | undefined => {
    const parsed = poolerSchema.safeParse(input);
    if (!parsed.success) return undefined;
    const primary = parsed.data.find((entry) => entry.database_type === "PRIMARY");
    if (primary == null) return undefined;
    try {
        const url = new URL(primary.connection_string);
        if (
            !["postgres:", "postgresql:"].includes(url.protocol) ||
            !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) ||
            url.username !== `postgres.${production.supabaseProjectRef}` ||
            url.pathname !== "/postgres"
        )
            return undefined;
        // Never forward API-provided passwords, query options or fragment text.
        return `postgresql://${url.username}@${url.hostname}:5432/postgres?sslmode=require&connect_timeout=15`;
    } catch {
        return undefined;
    }
};

/** The CLI reads PGPASSWORD via pgconn.ParseConfig for explicit passwordless remote URLs. */
export const migrationCliEnvironment = (password: string) => ({
    env: { PGPASSWORD: password, PGSSLMODE: "require", SUPABASE_TELEMETRY_DISABLED: "true" },
    removeVariables: [
        "OP_SERVICE_ACCOUNT_TOKEN",
        "GITHUB_TOKEN",
        "VERCEL_API_TOKEN",
        "PULUMI_ACCESS_TOKEN",
        "PULUMI_CONFIG_PASSPHRASE",
        "PULUMI_CONFIG_PASSPHRASE_FILE",
        "MONEYFLOW_INFRA_SECRETS_FILE",
        "SUPABASE_ACCESS_TOKEN",
        "SUPABASE_DB_PASSWORD",
        "PGSERVICE",
        "PGSERVICEFILE",
        "PGPASSFILE",
        "PGOPTIONS",
        "PGHOST",
        "PGPORT",
        "PGUSER",
        "PGDATABASE"
    ],
    captureStderr: true
});
