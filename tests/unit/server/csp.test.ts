/** @vitest-environment node */
import { readdirSync } from "node:fs";

import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";

import { config, proxy } from "@/proxy";

afterEach(() => vi.unstubAllEnvs());

it("covers every protected page including onboarding while keeping marketing and APIs separate", () => {
    for (const group of ["(app)", "(onboarding)"]) {
        const files = readdirSync("src/app/" + group, { recursive: true, encoding: "utf8" });
        for (const file of files.filter((path) => path.endsWith("/page.tsx"))) {
            const url = "/" + file.replace("/page.tsx", "").replace("[token]", "fixture");
            expect(unstable_doesMiddlewareMatch({ config, url }), url).toBe(true);
        }
    }
    for (const url of [
        "/",
        "/api/trpc/vault.list",
        "/_next/static/chunks/app.js",
        "/favicon.ico"
    ]) {
        expect(unstable_doesMiddlewareMatch({ config, url }), url).toBe(false);
    }
});

it("binds each rendered document to a fresh nonce and the configured Supabase origins", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example/path");
    const request = new NextRequest("https://moneytag.me/unlock", {
        headers: { "Content-Security-Policy": "script-src 'unsafe-inline'" }
    });
    const response = proxy(request);
    const policy = response.headers.get("Content-Security-Policy");
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(policy).toMatch(
        /script-src 'self' 'nonce-[A-Za-z0-9+/]{24}' 'strict-dynamic' 'wasm-unsafe-eval';/
    );
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain("connect-src 'self' https://project.example wss://project.example;");
    expect(policy).toContain("script-src-attr 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(proxy(request).headers.get("Content-Security-Policy")).not.toBe(policy);
});

it("allows development hot reload and local Realtime only on the configured ports", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const policy = proxy(new NextRequest("http://localhost:3000/dashboard")).headers.get(
        "Content-Security-Policy"
    );
    expect(policy).toContain("'unsafe-eval'");
    expect(policy).toContain(
        "connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321 ws://localhost:3000;"
    );
});
