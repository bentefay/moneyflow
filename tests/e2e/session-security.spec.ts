import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium, test, expect, type Page } from "@playwright/test";

import { createNewIdentity, unlockFixture } from "./helpers/auth";
import { E2E_BASE_URL } from "./helpers/base-url";
import { goToTransactions } from "./helpers/nav";
import { awaitVaultPersistence } from "./helpers/persistence";

function durationSelector(page: Page) {
    return page.getByLabel("Require full unlock after");
}

// Never return a stored credential to the runner, including in a failing assertion.
async function storedSession(page: Page) {
    return page.evaluate(() => ({
        remembered: localStorage.getItem("moneyflow_session") !== null,
        legacy: sessionStorage.getItem("moneyflow_session") !== null,
        plaintextKeys: [...Object.values(localStorage), ...Object.values(sessionStorage)].some(
            (value) => /"(?:secretKey|encSecretKey|privateKey|mnemonic)"\s*:/.test(value)
        )
    }));
}

async function chooseDuration(page: Page, value: string) {
    const remember = durationSelector(page);
    await remember.selectOption(value);
    await expect(remember).toBeEnabled();
    await expect(remember).toHaveValue(value);
    await expect
        .poll(() => storedSession(page))
        .toEqual({
            remembered: value !== "off",
            legacy: false,
            plaintextKeys: false
        });
}

test("refresh requires a fresh unlock unless the current vault is remembered", async ({ page }) => {
    test.setTimeout(120000);
    await createNewIdentity(page);
    const remember = durationSelector(page);
    await expect(remember).toHaveValue("off");
    await expect(remember.locator("option")).toHaveText([
        "Off",
        "12 hours",
        "24 hours",
        "7 days",
        "30 days",
        "Until I lock it"
    ]);
    expect(await storedSession(page)).toEqual({
        remembered: false,
        legacy: false,
        plaintextKeys: false
    });
    const idle = page.getByLabel("Lock after inactivity");
    await expect(idle).toHaveValue("0");
    await expect(idle.locator("option")).toHaveText([
        "Off",
        "5 minutes",
        "15 minutes",
        "1 hour",
        "12 hours",
        "1 day",
        "3 days",
        "7 days",
        "15 days"
    ]);
    await idle.selectOption("15");
    await awaitVaultPersistence(page);
    await page.reload();
    await page.waitForURL((url) => url.pathname === "/unlock");
    await unlockFixture(page);
    await expect(idle).toHaveValue("15");
    await chooseDuration(page, "24");
    await chooseDuration(page, "off");
    await expect(idle).toBeEnabled();
    await chooseDuration(page, "12");
    await page.reload();
    await expect(page.getByRole("button", { name: "Unlock again" })).toBeVisible();
    await expect(remember).toHaveValue("12");
    await expect(remember.locator('option[value="720"]')).toBeDisabled();
    await expect(idle).toBeDisabled();
    await remember.selectOption("off");
    await page.waitForURL((url) => url.pathname === "/unlock");
    expect(await storedSession(page)).toEqual({
        remembered: false,
        legacy: false,
        plaintextKeys: false
    });
});

test("a trusted browser can reopen the same vault after restart", async () => {
    test.setTimeout(120000);
    // The device's non-exportable key lives in IndexedDB. Reopen the actual profile rather
    // than serialising credentials or copying raw browser storage into a test artifact.
    const profile = await mkdtemp(join(tmpdir(), "moneytag-remember-"));
    const launch = () =>
        chromium.launchPersistentContext(profile, { headless: true, baseURL: E2E_BASE_URL });
    try {
        const initial = await launch();
        try {
            const page = await initial.newPage();
            await createNewIdentity(page);
            await page.getByLabel("Lock after inactivity").selectOption("15");
            await chooseDuration(page, "168");
            await awaitVaultPersistence(page);
        } finally {
            await initial.close();
        }
        const reopened = await launch();
        try {
            const page = await reopened.newPage();
            await page.goto("/settings");
            await expect(page.getByRole("button", { name: "Unlock again" })).toBeVisible();
            await expect(durationSelector(page)).toHaveValue("168");
            expect(await storedSession(page)).toEqual({
                remembered: true,
                legacy: false,
                plaintextKeys: false
            });
        } finally {
            await reopened.close();
        }
        const idle = await launch();
        try {
            // Simulate elapsed time while all MoneyTag windows were closed.
            const page = await idle.newPage();
            await page.goto("/");
            await page.evaluate(() =>
                localStorage.setItem("moneyflow_last_activity", String(Date.now() - 16 * 60000))
            );
            await page.goto("/settings");
            await page.waitForURL((url) => url.pathname === "/unlock");
            expect((await storedSession(page)).remembered).toBe(false);
        } finally {
            await idle.close();
        }
    } finally {
        await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    }
});

test("explicit lock clears active tabs and remembered sessions", async ({ page, context }) => {
    test.setTimeout(90000);
    await createNewIdentity(page);
    await chooseDuration(page, "0");
    const other = await context.newPage();
    await other.goto("/transactions");
    await expect(other.getByTestId("transaction-table-toolbar")).toBeVisible();
    await page.getByRole("button", { name: "Lock", exact: true }).click();
    for (const tab of [page, other]) {
        await tab.waitForURL((url) => url.pathname === "/unlock");
        expect(await storedSession(tab)).toEqual({
            remembered: false,
            legacy: false,
            plaintextKeys: false
        });
    }
});

test("a full unlock expires after 30 days even when the last activity was recent", async ({
    page
}) => {
    await createNewIdentity(page);
    await page.getByLabel("Lock after inactivity").selectOption("21600");
    await chooseDuration(page, "720");
    await awaitVaultPersistence(page);
    const start = Date.now();
    for (const day of [12, 24]) {
        await page.clock.setFixedTime(new Date(start + day * 86400000));
        await page.keyboard.press("Tab");
        await expect(durationSelector(page)).toHaveValue("720");
    }
    await page.clock.setFixedTime(new Date(start + 30 * 86400000));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForURL((url) => url.pathname === "/unlock");
    expect((await storedSession(page)).remembered).toBe(false);
});

test("activity is shared between tabs and inactivity locks both", async ({ page, context }) => {
    test.setTimeout(90000);
    await createNewIdentity(page);
    await page.getByLabel("Lock after inactivity").selectOption("5");
    await chooseDuration(page, "720");
    await awaitVaultPersistence(page);
    const activity = () =>
        page.evaluate(() => Number(localStorage.getItem("moneyflow_last_activity")));
    const initial = await activity();
    expect(initial).toBeGreaterThan(0);
    const other = await context.newPage();
    await other.goto("/settings");
    await expect(other.getByRole("button", { name: "Unlock again" })).toBeVisible();
    expect(await activity()).toBe(initial);

    // Record a real interaction before advancing either clock. A future timestamp
    // from a tab whose clock advances first would correctly trigger a protective lock.
    await expect.poll(() => other.evaluate(() => Date.now())).toBeGreaterThan(initial + 1000);
    await other.keyboard.press("Tab");
    await expect.poll(activity).toBeGreaterThan(initial + 1000);
    const updated = await activity();
    await page.clock.setFixedTime(new Date(initial + 300000));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(durationSelector(page)).toHaveValue("720");
    await page.clock.setFixedTime(new Date(updated + 300000));
    for (const tab of [page, other]) {
        await tab.waitForURL((url) => url.pathname === "/unlock");
        expect(await storedSession(tab)).toEqual({
            remembered: false,
            legacy: false,
            plaintextKeys: false
        });
    }
});

test("lock shields an unsaved row until storage recovers", async ({ page }) => {
    test.setTimeout(90000);
    await createNewIdentity(page);
    await goToTransactions(page);
    await page.route("**/api/trpc/sync.pushUpdates**", (route) => route.abort());
    await page.evaluate(() => {
        const original = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function (...args) {
            if (args[1] === "readwrite")
                throw new DOMException("Synthetic quota failure", "QuotaExceededError");
            return original.apply(this, args);
        };
        window.addEventListener(
            "restore-storage",
            () => {
                IDBDatabase.prototype.transaction = original;
            },
            { once: true }
        );
    });
    await page.getByTestId("add-transaction-button").click();
    const rows = page.getByTestId("transaction-row");
    await expect(rows).toHaveCount(1);
    await page.getByRole("button", { name: "Lock", exact: true }).click();
    const shield = page.getByRole("dialog", { name: "Locking vault" });
    await expect(shield.getByRole("button", { name: "Retry now" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(shield).toBeVisible();
    await expect(rows).toBeHidden();
    await page.evaluate(() => window.dispatchEvent(new Event("restore-storage")));
    await page.waitForURL((url) => url.pathname === "/unlock");
    await page.unroute("**/api/trpc/sync.pushUpdates**");
    await unlockFixture(page);
    await goToTransactions(page);
    await expect(rows).toHaveCount(1);
});
