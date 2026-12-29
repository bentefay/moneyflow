import { randomBytes } from "node:crypto";

import { type NextRequest, NextResponse } from "next/server";

import { requireSecureSupabaseUrl } from "@/lib/supabase/url";

function connectionSources(request: NextRequest) {
    const sources = ["'self'"];
    const configured = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (configured) {
        const endpoint = new URL(requireSecureSupabaseUrl(configured, process.env.NODE_ENV));
        sources.push(endpoint.origin);
        endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
        sources.push(endpoint.origin);
    }
    if (process.env.NODE_ENV === "development") {
        // Next's development server uses a same-host WebSocket for hot reload.
        const url = new URL(request.url);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        sources.push(url.origin);
    }
    return sources.join(" ");
}

export function proxy(request: NextRequest) {
    const nonce = randomBytes(18).toString("base64");
    const development = process.env.NODE_ENV === "development";
    const policy = [
        "default-src 'self'",
        // Loro and libsodium need WASM compilation. Only React development tools need JS eval.
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${development ? " 'unsafe-eval'" : ""}`,
        "script-src-attr 'none'",
        // Radix and React generate positioning styles and scroll-lock stylesheets at runtime.
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self'",
        `connect-src ${connectionSources(request)}`,
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "frame-src 'none'"
    ].join("; ");

    // The renderer reads the policy from request headers. The browser must see the same nonce.
    const headers = new Headers(request.headers);
    headers.set("Content-Security-Policy", policy);
    const response = NextResponse.next({ request: { headers } });
    response.headers.set("Content-Security-Policy", policy);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
}

// Marketing is statically rendered. Links into the protected app start a fresh document.
export const config = {
    matcher: [
        "/accounts/:path*",
        "/automations/:path*",
        "/dashboard/:path*",
        "/imports/:path*",
        "/invite/:path*",
        "/new-user/:path*",
        "/people/:path*",
        "/settings/:path*",
        "/statuses/:path*",
        "/tags/:path*",
        "/transactions/:path*",
        "/tx-descriptions/:path*",
        "/unlock/:path*"
    ]
};
