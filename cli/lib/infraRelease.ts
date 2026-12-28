import { z } from "zod";

import { production, readManagementJson } from "../../infra/production";
import type { ExitCode } from "./exec";
import { resolveInfraSecrets } from "./infra";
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
