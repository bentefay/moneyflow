import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { z } from "zod";

import { scenarios, type Scenario } from "../../src/lib/development/catalog";
import { listIdentities, replaceScenario } from "../../src/lib/development/identity-store";
import { execCapture } from "./exec";
import { startDevelopment } from "./next";
import { repoRoot } from "./paths";

const usage =
    "run dev seed <all|list|fresh|personal|household|complex|automation|raw|large> [--reset]\nrun dev identity list | open <id>";

export function developmentCommand(args: readonly string[]) {
    const [group, action, option] = args;
    if (args.length > 3) return null;
    if (group === "identity") {
        if (action === "list" && !option) return { kind: "identities" } as const;
        if (action === "open" && option) return { kind: "open", id: option } as const;
    }
    if (group !== "seed") return null;
    if (action === "list" && !option) return { kind: "scenarios" } as const;
    if (option && option !== "--reset") return null;
    const selected = scenarios.filter((item) =>
        action === "all" ? item.id !== "large" : item.id === action
    );
    return selected.length
        ? ({ kind: "seed", selected, reset: option === "--reset" } as const)
        : null;
}

// Only use Next's listener in this checkout. Never accept an arbitrary origin from a lock file.
async function devOrigin() {
    try {
        const lock = z
            .object({
                pid: z.number().int().positive(),
                port: z.number().int().positive().max(65535)
            })
            .parse(JSON.parse(await readFile(join(repoRoot, ".next/dev/lock"), "utf8")));
        process.kill(lock.pid, 0);
        return "http://localhost:" + lock.port;
    } catch {
        return null;
    }
}

async function seed(origin: string, selected: readonly Scenario[]) {
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch();
    try {
        for (const scenario of selected) {
            console.log("Creating " + scenario.name);
            const pages = await Promise.all(
                scenario.people.map(async (name) => {
                    const page = await browser.newPage({
                        baseURL: origin,
                        timezoneId: "Australia/Brisbane"
                    });
                    await page.goto("/dev-seed", { timeout: 90000 });
                    await page.waitForFunction(() => Boolean(window.moneyTagSeed));
                    const identity = await page.evaluate(() => window.moneyTagSeed?.register());
                    if (!identity) throw new Error("registration");
                    return { page, name, ...identity };
                })
            );
            const [owner, ...guests] = pages;
            if (!owner) throw new Error("missing owner");
            const vaultId = await owner.page.evaluate(
                ({ id, hashes }) => window.moneyTagSeed?.create(id, hashes),
                { id: scenario.id, hashes: pages.map((p) => p.hash) }
            );
            if (!vaultId) throw new Error("vault creation");
            for (const guest of guests) {
                await owner.page.goto("/settings");
                await owner.page.getByTestId("generate-invite-button").click();
                const invite = new URL(
                    await owner.page.getByTestId("invite-url-input").inputValue()
                );
                if (invite.origin !== origin || !invite.pathname.startsWith("/invite/"))
                    throw new Error("invite");
                await guest.page.goto(invite.href);
                await guest.page.getByRole("button", { name: /accept invitation/i }).click();
                await guest.page.waitForURL(origin + "/transactions");
                await guest.page.getByTestId("add-transaction-button").waitFor();
            }
            await replaceScenario(
                scenario.id,
                pages.map(({ name, phrase }) => ({
                    name,
                    phrase,
                    id: scenario.id + "/" + name.toLowerCase()
                }))
            );
            await Promise.all(pages.map((item) => item.page.close()));
        }
    } finally {
        await browser.close();
    }
}

async function openIdentity(origin: string, id: string) {
    if (!/^[a-zA-Z0-9/-]+$/.test(id)) return 1;
    const session = "-s=moneytag-dev";
    const result = await execCapture("playwright-cli", [session, "open", origin + "/unlock"]);
    if (result.code !== 0) return result.code;
    const code = `async page=>{
        await page.getByTestId("developer-identities").click();
        await page.locator('[data-dev-identity="${id}"]').click();
        await page.waitForURL("**/transactions");
        return "opened"
    }`;
    const opened = await execCapture("playwright-cli", [session, "run-code", code]);
    if (opened.code || opened.stdout.includes("### Error")) return 1;
    console.log("Opened " + id + " in run browser " + session);
    return 0;
}

export async function runDevelopmentCommand(args: readonly string[]) {
    const command = developmentCommand(args);
    if (!command) {
        console.error(usage);
        return 1;
    }
    if (process.env.NODE_ENV === "production") return 1;
    const controller = new AbortController();
    let server: Promise<number> | undefined;
    try {
        const saved = await listIdentities();
        const seeded = (scenario: Scenario) =>
            scenario.people.every((name) =>
                saved.some((item) => item.id === scenario.id + "/" + name.toLowerCase())
            );
        if (command.kind === "identities") {
            for (const item of saved) console.log(item.id, item.name);
            return 0;
        }
        if (command.kind === "scenarios") {
            for (const scenario of scenarios)
                console.log(scenario.id, scenario.name, seeded(scenario) ? "ready" : "unseeded");
            return 0;
        }
        let origin = await devOrigin();
        if (command.kind === "open") {
            if (!origin || !saved.some((item) => item.id === command.id)) {
                console.error("Start run dev and choose an ID from run dev identity list.");
                return 1;
            }
            return await openIdentity(origin, command.id);
        }
        const selected = command.selected.filter((item) => command.reset || !seeded(item));
        if (!selected.length) {
            console.log("Already seeded. Use --reset to replace built-in identities.");
            return 0;
        }
        if (!origin) {
            server = startDevelopment(["--port", "0"], controller.signal);
            for (let i = 0; i < 100 && !origin; i++) {
                await delay(200);
                origin = await devOrigin();
            }
        }
        if (!origin) throw new Error("server");
        const check = await fetch(origin + "/api/dev-identities", {
            method: "HEAD",
            headers: { "X-MoneyTag-Dev": "1" },
            redirect: "error"
        });
        if (check.status !== 204) {
            console.error("Start a loopback run dev server with local Supabase.");
            return 1;
        }
        await seed(origin, selected);
        console.log("Open Developer identities from the lock on /unlock.");
        return 0;
    } catch {
        console.error(
            "Developer setup failed. Check the local database, run browser install and verify the dev server."
        );
        return 1;
    } finally {
        controller.abort();
        await server;
    }
}
