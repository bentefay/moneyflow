// @vitest-environment node

import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HEAD, POST } from "@/app/api/dev-identities/route";
import { generateSeedPhrase } from "@/lib/crypto/seed";
import { developmentIdentitiesEnabled } from "@/lib/development/enabled";
import {
    listIdentities,
    readIdentity,
    replaceScenario,
    saveIdentity
} from "@/lib/development/identity-store";

const origin = "http://localhost:3000";
const local = "http://127.0.0.1:54321";
const route = origin + "/api/dev-identities";

function post(data: unknown, headers?: Record<string, string>) {
    return POST(
        new Request(route, {
            method: "POST",
            headers: {
                host: "localhost:3000",
                origin,
                "x-moneytag-dev": "1",
                "content-type": "application/json",
                ...headers
            },
            body: JSON.stringify(data)
        })
    );
}

describe("local developer identities", () => {
    let directory: string;

    beforeEach(async () => {
        directory = await mkdtemp(join(tmpdir(), "moneytag-dev-test-"));
        vi.stubEnv("MONEYTAG_DEV_DIR", directory);
        vi.stubEnv("MONEYTAG_DEV_LOOPBACK", "1");
        vi.stubEnv("NODE_ENV", "development");
        vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", local);
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await rm(directory, { recursive: true, force: true });
    });

    it.each([
        ["NODE_ENV", "production"],
        ["NODE_ENV", "test"],
        ["MONEYTAG_DEV_LOOPBACK", undefined],
        ["NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co"],
        ["NEXT_PUBLIC_SUPABASE_URL", "http://localhost.example.org"],
        ["NEXT_PUBLIC_SUPABASE_URL", undefined]
    ] as const)("returns 404 before touching disk with %s=%s", async (key, value) => {
        vi.stubEnv(key, value);
        const result = await post({ action: "save", name: "Local", phrase: generateSeedPhrase() });
        expect(result.status).toBe(404);
        expect(
            HEAD(
                new Request(route, {
                    method: "HEAD",
                    headers: { host: "localhost:3000", "x-moneytag-dev": "1" }
                })
            ).status
        ).toBe(404);
        expect(await readdir(directory)).toEqual([]);
    });

    it.each<Record<string, string>>([
        { origin: "" },
        { origin: "http://localhost:3001" },
        { host: "remote.example", origin: "http://remote.example" },
        { "sec-fetch-site": "cross-site" },
        { "x-forwarded-host": "remote.example" },
        { "x-forwarded-proto": "https" },
        { "x-moneytag-dev": "" }
    ])("denies mismatched request headers %j", async (headers) => {
        const result = await post({ action: "list" }, headers);
        expect(result.status).toBe(404);
    });

    it("probes availability without listing identities or exposing recovery phrases", async () => {
        expect(developmentIdentitiesEnabled(origin)).toBe(true);
        expect(developmentIdentitiesEnabled("https://moneytag.me")).toBe(false);
        const response = HEAD(
            new Request(route, {
                method: "HEAD",
                headers: { host: "localhost:3000", "x-moneytag-dev": "1" }
            })
        );
        expect(response.status).toBe(204);
        expect(response.headers.get("cache-control")).toContain("no-store");
        expect((await post({ action: "list" }, { "content-type": "text/plain" })).status).toBe(415);
    });

    it("stores one normalized phrase and returns it only for an explicit uncached read", async () => {
        const phrase = generateSeedPhrase();
        const created = await post({
            action: "save",
            name: " Alex ",
            phrase: phrase.toUpperCase().replaceAll(" ", "  ")
        });
        expect(created.status).toBe(200);
        const { id } = await created.json();
        expect((await stat(join(directory, "identities.json"))).mode & 0o777).toBe(0o600);
        const duplicate = await post({ action: "save", name: "Other", phrase });
        expect(duplicate.status).toBe(409);
        expect(await duplicate.text()).not.toContain(phrase);
        const list = await post({ action: "list" });
        expect(await list.json()).toEqual({ identities: [{ name: "Alex", id }] });
        const read = await post({ action: "read", id });
        expect(await read.json()).toEqual({ phrase });
        expect(read.headers.get("cache-control")).toContain("no-store");
        expect((await post({ action: "rename", id, name: "Sam", description: "Debug" })).ok).toBe(
            true
        );
        expect(await listIdentities()).toEqual([{ name: "Sam", id, description: "Debug" }]);
        expect((await post({ action: "forget", id })).ok).toBe(true);
        expect((await post({ action: "read", id })).status).toBe(404);
        expect(await listIdentities()).toEqual([]);
    });

    it("rejects invalid credentials and prevents callers from impersonating a seeded identity", async () => {
        const phrase = generateSeedPhrase();
        for (const fields of [
            { phrase: "invalid" },
            { phrase: phrase + " extra" },
            { phrase, scenario: "household" },
            { phrase, id: "household/alex" }
        ]) {
            const reply = await post({ action: "save", name: "Local", ...fields });
            expect(reply.status).toBe(400);
            expect(await reply.text()).not.toContain(phrase);
        }
        expect(await listIdentities()).toEqual([]);
    });

    it("preserves manual identities and other scenarios through concurrent updates and resets", async () => {
        const phrase = generateSeedPhrase();
        const scenario = (id: string) => ({
            id: id + "/alex",
            name: "Alex",
            phrase: generateSeedPhrase()
        });
        const fresh = scenario("fresh");
        const household = scenario("household");
        const [manual] = await Promise.all([
            saveIdentity({ name: "Alex", phrase }),
            replaceScenario("fresh", [fresh]),
            replaceScenario("household", [household])
        ]);
        const reset = scenario("household");
        await replaceScenario("household", [reset]);
        expect(await readIdentity(manual)).toBe(phrase);
        expect(await readIdentity(fresh.id)).toBe(fresh.phrase);
        expect(await readIdentity(household.id)).toBe(reset.phrase);
        await expect(replaceScenario("household", [{ ...reset, id: manual }])).rejects.toThrow();
        expect(await readIdentity(household.id)).toBe(reset.phrase);
        expect(await readdir(directory)).toEqual(["identities.json"]);
    });

    it("does not overwrite or echo a corrupted library", async () => {
        const contents = generateSeedPhrase();
        const file = join(directory, "identities.json");
        await writeFile(file, contents);
        const reply = await post({ action: "save", name: "New", phrase: generateSeedPhrase() });
        expect(reply.status).toBe(500);
        expect(await reply.text()).not.toContain(contents);
        expect(await readFile(file, "utf8")).toEqual(contents);
    });
});
