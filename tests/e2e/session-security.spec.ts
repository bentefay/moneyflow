import { test, expect } from "@playwright/test";

import { createNewIdentity, unlockFixture } from "./helpers/auth";
import { goToTransactions } from "./helpers/nav";

test("refresh requires an unlock unless the current vault was remembered", async ({ page }) => {
    test.setTimeout(120000);
    await createNewIdentity(page);
    const remember = page.getByRole("checkbox", { name: "Keep me unlocked when I refresh" });
    await expect(remember).not.toBeChecked();
    const idle = page.getByLabel("Lock after inactivity");
    await expect(idle).toHaveValue("0");
    await idle.selectOption("15");
    await page.reload();
    await page.waitForURL((url) => url.pathname === "/unlock");
    await unlockFixture(page);
    await expect(idle).toHaveValue("15");
    await remember.check();
    await expect(remember).toBeChecked();
    await page.reload();
    await expect(page.getByRole("button", { name: "Unlock again" })).toBeVisible();
    await expect(remember).toBeChecked();
    await expect(idle).toBeDisabled();
    await remember.uncheck();
    expect(await page.evaluate(() => sessionStorage.getItem("moneyflow_session") === null)).toBe(
        true
    );
    await page.reload();
    await page.waitForURL((url) => url.pathname === "/unlock");
});

test("explicit lock clears active tabs and remembered sessions", async ({ page, context }) => {
    test.setTimeout(90000);
    await createNewIdentity(page);
    const other = await context.newPage();
    await other.goto("/transactions");
    await unlockFixture(other, page);
    await expect(other.getByTestId("transaction-table-toolbar")).toBeVisible();
    await page.getByRole("checkbox", { name: "Keep me unlocked when I refresh" }).check();
    await page.getByRole("button", { name: "Lock", exact: true }).click();
    for (const tab of [page, other]) {
        await tab.waitForURL((url) => url.pathname === "/unlock");
        expect(await tab.evaluate(() => sessionStorage.getItem("moneyflow_session") === null)).toBe(
            true
        );
    }
});

test("lock shields an unsaved row until storage recovers", async ({ page }) => {
    test.setTimeout(90000);
    await createNewIdentity(page);
    await goToTransactions(page);
    await page.route("**/api/trpc/sync.pushOps**", (route) => route.abort());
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
    await page.unroute("**/api/trpc/sync.pushOps**");
    await unlockFixture(page);
    await goToTransactions(page);
    await expect(rows).toHaveCount(1);
});
