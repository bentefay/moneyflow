import type { Page } from "@playwright/test";

import { awaitVaultPersistence } from "./persistence";

/** Follow the app's links so ordinary navigation keeps the in-memory signing session. */
async function navigate(page: Page, path: string): Promise<void> {
    await awaitVaultPersistence(page);
    if (new URL(page.url()).pathname === path) return;
    if (path === "/imports/new") {
        await goToImports(page);
        await page.locator('a[href="/imports/new"]').click();
    } else {
        const menu = page.getByRole("button", { name: "Open menu" });
        const link = page.locator(`nav a[href="${path}"]:visible`);
        // The persistence seam can be ready before the responsive shell mounts.
        await menu.or(link).first().waitFor({ state: "visible" });
        if (!(await link.isVisible())) await menu.click();
        await link.click();
    }
    await page.waitForURL((url) => url.pathname === path);
}

export async function goToTransactions(page: Page): Promise<void> {
    await navigate(page, "/transactions");
    // Wait for the transaction table toolbar which is always present (even in empty state)
    await page.locator('[data-testid="transaction-table-toolbar"]').waitFor({ timeout: 15000 });
}

export async function goToSettings(page: Page): Promise<void> {
    await navigate(page, "/settings");
    await page
        .getByRole("heading", { name: "Vault Settings", level: 1 })
        .waitFor({ timeout: 15000 });
}

export async function goToTags(page: Page): Promise<void> {
    await navigate(page, "/tags");
    await page.getByRole("heading", { name: "Tags", level: 1 }).waitFor({ timeout: 15000 });
    // Tags table only renders once a vault is selected.
    await page.getByRole("button", { name: /add tag/i }).waitFor({ timeout: 15000 });
}

export async function goToStatuses(page: Page): Promise<void> {
    await navigate(page, "/statuses");
    await page.getByRole("heading", { name: "Statuses", level: 1 }).waitFor({ timeout: 15000 });
    // The statuses table only renders once a vault is selected.
    await page.getByTestId("add-status-btn").waitFor({ timeout: 15000 });
}

export async function goToAccounts(page: Page): Promise<void> {
    await navigate(page, "/accounts");
    await page.getByRole("heading", { name: "Accounts", level: 1 }).waitFor({ timeout: 15000 });
}

export async function goToPeople(page: Page): Promise<void> {
    await navigate(page, "/people");
    await page.getByRole("heading", { name: "People", level: 1 }).waitFor({ timeout: 15000 });
    // The people table and its settlement card only render once a vault is selected. The card is
    // the right thing to wait for because it is the one element present in *every* settlement
    // state — obligations, settled, no-qualifying and incomplete all render it — so this converges
    // for every caller rather than only the ones expecting obligations.
    await page.getByTestId("settlement-summary").waitFor({ timeout: 15000 });
}

export async function goToAutomations(page: Page): Promise<void> {
    await navigate(page, "/automations");
    await page.getByRole("heading", { name: "Automations", level: 1 }).waitFor({ timeout: 15000 });
    // The field-rule manager only renders once a vault is selected.
    await page.locator('[data-testid="new-rule-btn"]').waitFor({ timeout: 15000 });
}

export async function goToImports(page: Page): Promise<void> {
    await navigate(page, "/imports");
    await page.getByRole("heading", { name: "Imports", level: 1 }).waitFor({ timeout: 15000 });
}

export async function goToTxDescriptions(page: Page): Promise<void> {
    await navigate(page, "/tx-descriptions");
    await page
        .getByRole("heading", { name: "Tx Descriptions", level: 1 })
        .waitFor({ timeout: 15000 });
}

export async function goToImportNew(page: Page): Promise<void> {
    await navigate(page, "/imports/new");
    await page.getByRole("heading", { name: /Import Transactions/i }).waitFor({ timeout: 15000 });
}
