import { z } from "zod";

export const production = {
    supabaseProjectRef: "jyzsetsvvhawrbmhzyas",
    vercelTeamId: "team_sgHoGdkKolBj895q2ySsmTsA",
    vercelProjectId: "prj_RZ24F3VbUqOvHQBjGoG4nmF7dh2Z",
    publicDomain: "moneythread.me",
    appOrigin: "https://moneyflowvault.vercel.app"
} as const;

/** Never include response bodies in failures: management APIs can return credentials. */
export const readManagementJson = async (url: string, token: string): Promise<unknown> => {
    const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30_000),
        redirect: "error"
    });
    if (!response.ok) throw new Error(`Management API request failed with HTTP ${response.status}`);
    try {
        return await response.json();
    } catch {
        // JSON parser messages can contain a snippet of the credential-bearing response body.
        throw new Error("Management API response was not valid JSON");
    }
};

const jwtConfigSchema = z.object({ jwt_secret: z.string().min(32) });
const publishableKeyPrefix = "sb_publishable_";
const publishableKeySchema = z
    .string()
    .startsWith(publishableKeyPrefix)
    .min(publishableKeyPrefix.length + 1);

/** Validate before removing Pulumi's secret classification for the browser-facing value. */
export const requirePublishableKey = (value: string): string => {
    const result = publishableKeySchema.safeParse(value);
    if (!result.success) throw new Error("Supabase did not return a usable publishable key");
    return result.data;
};

export const readProductionJwtSecret = async (token: string): Promise<string> => {
    const result = jwtConfigSchema.safeParse(
        await readManagementJson(
            `https://api.supabase.com/v1/projects/${production.supabaseProjectRef}/postgrest`,
            token
        )
    );
    if (!result.success) throw new Error("Supabase did not return the production JWT secret");
    return result.data.jwt_secret;
};
