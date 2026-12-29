/**
 * Public landing page journeys.
 *
 * Covers the unauthenticated entry path: land on `/`, follow the primary call to action, and
 * arrive at the new-user flow. Assertions target destinations and behaviour rather than the
 * wording of any given sentence, so marketing copy stays editable.
 */

import { expect, test } from "@playwright/test";

const DESKTOP = { width: 1280, height: 800 };
const MOBILE = { width: 390, height: 844 };

test.describe("Public landing page", () => {
    test("takes an unauthenticated visitor from landing to vault creation", async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        await page.goto("/");

        // The landing page must render for a visitor with no identity and no vault.
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

        await page
            .getByRole("main")
            .getByRole("link", { name: /create a vault/i })
            .first()
            .click();

        await page.waitForURL("**/new-user");
        // The new-user entry point offers a way to generate credentials.
        await expect(page.locator('[data-testid="generate-button"]')).toBeVisible();
    });

    test("offers returning visitors the unlock flow", async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        await page.goto("/");

        await page
            .getByRole("banner")
            .getByRole("link", { name: /unlock/i })
            .click();

        await page.waitForURL("**/unlock");
        await expect(page.locator('[data-testid="seed-word-input-0"]')).toBeVisible();
    });

    test("navigates to in-page sections from the header", async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        await page.goto("/");
        // Exercise client-side history once the header has hydrated.
        await expect(
            page.getByRole("button", { name: /open main menu/i, includeHidden: true })
        ).toBeEnabled();

        await page
            .getByRole("banner")
            .getByRole("link", { name: /what it does/i })
            .click();

        await expect(page).toHaveURL(/#features$/);
        await expect(page.locator("#features h2")).toBeInViewport();

        await test.step("restore the section and page through browser history", async () => {
            const header = page.getByRole("banner");
            await header.getByRole("link", { name: /security/i }).click();
            await expect(page).toHaveURL(/#security$/);
            await expect(page.locator("#security h2")).toBeInViewport();
            await header.getByRole("link", { name: /create a vault/i }).click();
            await expect(page.getByTestId("generate-button")).toBeVisible();

            await page.goBack();
            await expect(page).toHaveURL(/#security$/);
            await expect(page.locator("#security h2")).toBeInViewport();
            await page.goBack();
            await expect(page).toHaveURL(/#features$/);
            await expect(page.locator("#features h2")).toBeInViewport();
            await page.goForward();
            await expect(page.locator("#security h2")).toBeInViewport();
            await page.goForward();
            await expect(page.getByTestId("generate-button")).toBeVisible();
        });
    });

    test("reaches vault creation through the mobile menu", async ({ page }) => {
        await page.setViewportSize(MOBILE);
        await page.goto("/");

        const trigger = page.getByRole("button", { name: /open main menu/i });
        const menu = page.getByRole("dialog", { name: /main menu/i });
        await trigger.click();
        await expect(menu.getByRole("link", { name: /security/i })).toBeInViewport();
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await test.step("reach every menu link on a short screen", async () => {
            await page.setViewportSize({ width: 568, height: 240 });
            await trigger.click();
            const links = menu.getByRole("link");
            await expect(links).toHaveCount(4);
            for (const link of await links.all()) {
                await link.scrollIntoViewIfNeeded();
                await expect(link).toBeInViewport({ ratio: 1 });
            }
            await menu.getByRole("link", { name: /create a vault/i }).click();
        });

        await page.waitForURL("**/new-user");
        await expect(page.locator('[data-testid="generate-button"]')).toBeVisible();
    });

    test("keeps the primary call to action reachable without horizontal overflow on mobile", async ({
        page
    }) => {
        await page.setViewportSize(MOBILE);
        await page.goto("/");

        await expect(
            page
                .getByRole("main")
                .getByRole("link", { name: /create a vault/i })
                .first()
        ).toBeInViewport();
        const overflows = await page.evaluate(
            () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        );
        expect(overflows).toBe(false);
    });

    test("exposes no dead placeholder links", async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        await page.goto("/");

        await test.step("both brand links have a single name and a working mark", async () => {
            for (const region of [page.getByRole("banner"), page.getByRole("contentinfo")]) {
                const home = region.getByRole("link", { name: "MoneyTag", exact: true });
                await expect(home).toHaveAttribute("href", "/");
                const mark = home.locator("img");
                await mark.scrollIntoViewIfNeeded();
                await expect
                    .poll(() => mark.evaluate((image: HTMLImageElement) => image.naturalWidth))
                    .toBeGreaterThan(0);
            }
        });

        // A `href="#"` link is focusable and clickable but goes nowhere.
        await expect(page.locator('a[href="#"]')).toHaveCount(0);
    });

    test("advertises no budgeting capability", async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        await page.goto("/");

        // Guards the frozen positioning end-to-end: this product categorises and allocates.
        await expect(page.getByRole("heading", { name: /smart budgeting/i })).toHaveCount(0);
        await expect(page.getByText(/spending insights/i)).toHaveCount(0);
    });

    test("makes no data-durability absolute about concurrent edits", async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        await page.goto("/");

        // The merge engine can drop a concurrent insert into a pruned account tree, so the copy
        // must not promise that simultaneous edits never overwrite one another (HS-016 / M-1).
        await expect(page.getByText(/will not overwrite each other/i)).toHaveCount(0);
        await expect(page.getByText(/never overwrite/i)).toHaveCount(0);
    });
});
