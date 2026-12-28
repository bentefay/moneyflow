import { z } from "zod";

import { production, readManagementJson } from "../../infra/production";
import type { ExitCode } from "./exec";
import { resolveInfraSecrets } from "./infra";
import type { InfrastructureRequest } from "./infraRequest";

// Allowlisted schemas strip all values and unneeded metadata before any output is printed.
export const environmentInventorySchema = z.object({
    envs: z.array(
        z.object({
            id: z.string(),
            key: z.string(),
            target: z.union([z.string(), z.array(z.string())]),
            type: z.string()
        })
    )
});
const migrationInventorySchema = z.array(
    z.object({ version: z.string(), name: z.string().optional() })
);
const projectInventorySchema = z.object({
    id: z.string(),
    framework: z.string().nullable().optional(),
    installCommand: z.string().nullable().optional(),
    ssoProtection: z.object({ deploymentType: z.string() }).nullable().optional(),
    targets: z
        .object({
            production: z
                .object({
                    id: z.string().optional(),
                    url: z.string().optional(),
                    readyState: z.string().optional(),
                    alias: z.array(z.string()).optional()
                })
                .nullable()
                .optional()
        })
        .optional()
});

export const inspectProduction = async (request: InfrastructureRequest): Promise<ExitCode> => {
    const resolution = await resolveInfraSecrets(request);
    if (resolution.kind !== "resolved") {
        console.error("run infra: could not obtain infrastructure credentials.");
        return 1;
    }
    const secrets = resolution.secrets.program;
    const requests = [
        {
            name: "Vercel environment variable metadata",
            schema: environmentInventorySchema,
            url: `https://api.vercel.com/v10/projects/${production.vercelProjectId}/env?teamId=${production.vercelTeamId}`,
            token: secrets.vercelApiToken
        },
        {
            name: "Vercel project and current deployment",
            schema: projectInventorySchema,
            url: `https://api.vercel.com/v9/projects/${production.vercelProjectId}?teamId=${production.vercelTeamId}`,
            token: secrets.vercelApiToken
        },
        {
            name: "Supabase migration history",
            schema: migrationInventorySchema,
            url: `https://api.supabase.com/v1/projects/${production.supabaseProjectRef}/database/migrations`,
            token: secrets.supabaseAccessToken
        }
    ];
    for (const request of requests) {
        try {
            const parsed = request.schema.safeParse(
                await readManagementJson(request.url, request.token)
            );
            if (!parsed.success) {
                console.error(`${request.name}: unexpected response shape; values withheld.`);
                return 1;
            }
            console.log(request.name, JSON.stringify(parsed.data));
        } catch {
            console.error(`${request.name}: request failed; response withheld.`);
            return 1;
        }
    }
    return 0;
};
