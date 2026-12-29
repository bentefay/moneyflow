import { z } from "zod";

import { isLoopbackHost } from "../supabase/url";

export const identitySummarySchema = z.strictObject({
    id: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(240).optional(),
    scenario: z.string().min(1).max(128).optional()
});

export type IdentitySummary = z.infer<typeof identitySummarySchema>;

export function isLoopbackUrl(value: string | undefined): boolean {
    if (!value || !URL.canParse(value)) return false;
    const url = new URL(value);
    return (
        (url.protocol === "http:" || url.protocol === "https:") &&
        !url.username &&
        !url.password &&
        isLoopbackHost(url.hostname)
    );
}

export function developmentIdentitiesEnabled(origin: string): boolean {
    return (
        process.env.NODE_ENV === "development" &&
        isLoopbackUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
        isLoopbackUrl(origin)
    );
}
