import { z } from "zod";

import { identitySummarySchema, isLoopbackUrl } from "@/lib/development/enabled";
import { isLocalDevelopment } from "@/lib/development/local";

const id = identitySummarySchema.shape.id;
const details = identitySummarySchema.pick({ name: true, description: true });
const command = z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("list") }),
    z.strictObject({ action: z.literal("read"), id }),
    details.extend({ action: z.literal("save"), phrase: z.string().max(512) }),
    details.extend({ action: z.literal("rename"), id }),
    z.strictObject({ action: z.literal("forget"), id })
]);

const headers = { "Cache-Control": "private, no-store" };

function permitted(request: Request): boolean {
    if (!isLocalDevelopment() || request.headers.get("x-moneytag-dev") !== "1") return false;
    const url = new URL(request.url);
    const host = request.headers.get("host");
    const origin = request.headers.get("origin");
    const forwarded = request.headers.get("x-forwarded-host");
    const protocol = request.headers.get("x-forwarded-proto");
    const site = request.headers.get("sec-fetch-site");
    // Next rewrites loopback IPs to localhost on request.url. Compare the actual Host with Origin.
    if (!host || !isLoopbackUrl(url.href) || !isLoopbackUrl(url.protocol + "//" + host))
        return false;
    if (
        new URL(url.protocol + "//" + host).port !== url.port ||
        (forwarded != null && forwarded !== host) ||
        (protocol != null && protocol + ":" !== url.protocol) ||
        (site != null && site !== "same-origin")
    )
        return false;
    return (request.method === "HEAD" && origin == null) || origin === url.protocol + "//" + host;
}

export function HEAD(request: Request): Response {
    return new Response(null, { status: permitted(request) ? 204 : 404, headers });
}

function failure(error: string, status: number): Response {
    return Response.json({ error }, { status, headers });
}

export async function POST(request: Request): Promise<Response> {
    if (!permitted(request)) return new Response(null, { status: 404, headers });
    const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") return failure("Expected a JSON request.", 415);
    const input = command.safeParse(await request.json().catch(() => null));
    if (!input.success) return failure("Invalid developer identity request.", 400);
    const store = await import("@/lib/development/identity-store");
    const data = input.data;
    try {
        switch (data.action) {
            case "list":
                return Response.json({ identities: await store.listIdentities() }, { headers });
            case "read":
                return Response.json({ phrase: await store.readIdentity(data.id) }, { headers });
            case "save":
                return Response.json(
                    {
                        id: await store.saveIdentity({
                            name: data.name,
                            description: data.description,
                            phrase: data.phrase
                        })
                    },
                    { headers }
                );
            case "rename":
                await store.renameIdentity(data.id, data.name, data.description);
                return Response.json({ ok: true }, { headers });
            case "forget":
                await store.forgetIdentity(data.id);
                return Response.json({ ok: true }, { headers });
        }
    } catch (error) {
        if (error instanceof store.IdentityStoreError) return failure(error.message, error.status);
        return failure("Could not access local developer identities.", 500);
    }
}
