import { z } from "zod";

import { production } from "../../infra/production";
import { resolveInfraSecrets } from "./infra";
import type { InfrastructureRequest } from "./infraRequest";

export const moneyThreadDomain = production.publicDomain;
const timestamp = z.union([z.number(), z.string()]).nullable().optional();
export const domainOwnershipSchema = z.object({
    domain: z.object({
        name: z.literal(moneyThreadDomain),
        verified: z.boolean().optional(),
        boughtAt: timestamp,
        expiresAt: timestamp,
        nameservers: z.array(z.string()).optional(),
        intendedNameservers: z.array(z.string()).optional(),
        customNameservers: z.array(z.string()).optional(),
        serviceType: z.string().optional()
    })
});
export const domainConfigurationSchema = z.object({
    misconfigured: z.boolean(),
    configuredBy: z.string().nullable(),
    acceptedChallenges: z.array(z.string()).optional(),
    recommendedCNAME: z.array(z.object({ rank: z.number(), value: z.string() })).optional(),
    recommendedIPv4: z.array(z.object({ rank: z.number(), value: z.array(z.string()) })).optional()
});
export const domainRecordsSchema = z.object({
    records: z.array(
        z
            .object({
                id: z.string(),
                name: z.string(),
                type: z.string(),
                value: z.string().optional(),
                ttl: z.number().optional()
            })
            .transform(({ value, ...record }) => ({
                ...record,
                ...(["A", "AAAA", "CNAME", "NS"].includes(record.type) ? { value } : {})
            }))
    ),
    pagination: z.object({ next: z.number().nullable().optional() }).optional()
});
export const domainContactStatusSchema = z.object({ verified: z.boolean() });
const projectDomainsSchema = z.object({
    domains: z.array(
        z.object({
            name: z.string(),
            verified: z.boolean(),
            redirect: z.string().nullable().optional(),
            redirectStatusCode: z.number().nullable().optional()
        })
    )
});

/** Fixed read-only endpoints; ownership contacts, TXT contents and raw failures never leave this boundary. */
export const inspectDomains = async (request: InfrastructureRequest): Promise<number> => {
    const resolution = await resolveInfraSecrets(request);
    if (resolution.kind === "stopped") {
        console.error(`run infra inspect-domains: stopped because ${resolution.reason}.`);
        return 1;
    }
    const token = resolution.secrets.program.vercelApiToken;
    const team = `teamId=${production.vercelTeamId}`;
    const requests = [
        {
            label: "Registrant verification status",
            path: `/v1/registrar/domains/${moneyThreadDomain}/contact-verification?${team}`,
            schema: domainContactStatusSchema
        },
        {
            label: "Domain ownership",
            path: `/v5/domains/${moneyThreadDomain}?${team}`,
            schema: domainOwnershipSchema
        },
        {
            label: "Apex DNS configuration",
            path: `/v6/domains/${moneyThreadDomain}/config?${team}&projectIdOrName=${production.vercelProjectId}&strict=true`,
            schema: domainConfigurationSchema
        },
        {
            label: "WWW DNS configuration",
            path: `/v6/domains/www.${moneyThreadDomain}/config?${team}&projectIdOrName=${production.vercelProjectId}&strict=true`,
            schema: domainConfigurationSchema
        },
        {
            label: "DNS records",
            path: `/v5/domains/${moneyThreadDomain}/records?${team}&limit=100`,
            schema: domainRecordsSchema
        },
        {
            label: "Project domains",
            path: `/v9/projects/${production.vercelProjectId}/domains?${team}`,
            schema: projectDomainsSchema
        }
    ];
    const results = await Promise.all(
        requests.map(async (entry) => {
            try {
                const response = await fetch(`https://api.vercel.com${entry.path}`, {
                    headers: { Authorization: `Bearer ${token}` },
                    redirect: "error",
                    signal: AbortSignal.timeout(30_000)
                });
                if (!response.ok) {
                    const timing =
                        entry.label === "Registrant verification status"
                            ? z
                                  .object({ code: z.literal("bought_too_recently") })
                                  .safeParse(await response.json().catch(() => null))
                            : undefined;
                    console.log(
                        JSON.stringify({
                            inspection: entry.label,
                            status: response.status,
                            response: "withheld",
                            ...(timing?.success ? { code: timing.data.code } : {})
                        })
                    );
                    return false;
                }
                const parsed = entry.schema.safeParse(await response.json());
                if (!parsed.success) {
                    console.error(`${entry.label}: unexpected metadata shape; response withheld.`);
                    return false;
                }
                console.log(entry.label, JSON.stringify(parsed.data));
                return true;
            } catch {
                console.error(`${entry.label}: read failed; diagnostics withheld.`);
                return false;
            }
        })
    );
    return results.every(Boolean) ? 0 : 1;
};
