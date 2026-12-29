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

    test("keeps both vault actions outside the mobile section menu", async ({ page }) => {
        await page.setViewportSize({ width: 360, height: 800 });
        await page.goto("/");

        const header = page.getByRole("banner");
        const unlock = header.getByRole("link", { name: "Unlock" });
        const create = header.getByRole("link", { name: "Create", exact: true });
        const trigger = header.getByRole("button", { name: /open main menu/i });
        const menu = page.getByRole("dialog", { name: /main menu/i });
        for (const action of [unlock, create, trigger]) {
            await expect(action).toBeInViewport({ ratio: 1 });
            expect(
                await action.evaluate((el) => Math.min(el.clientWidth, el.clientHeight))
            ).toBeGreaterThanOrEqual(44);
        }

        await test.step("dismiss with Escape or an outside click", async () => {
            await expect(trigger).toBeEnabled();
            await trigger.press("Enter");
            await expect(menu).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(menu).toBeHidden();
            await expect(trigger).toBeFocused();
            await trigger.click();
            await expect(menu).toBeVisible();
            await page.getByRole("heading", { level: 1 }).click({ position: { x: 5, y: 5 } });
            await expect(menu).toBeHidden();
        });

        await test.step("reach both sections on a short screen", async () => {
            await page.setViewportSize({ width: 568, height: 240 });
            await trigger.click();
            const links = menu.getByRole("link");
            await expect(links).toHaveCount(2);
            for (const link of await links.all()) {
                await expect(link).toBeInViewport({ ratio: 1 });
            }
            await menu.getByRole("link", { name: /what it does/i }).click();
            await expect(menu).toBeHidden();
            await expect(page).toHaveURL(/#features$/);
            await expect(page.locator("#features h2")).toBeInViewport();

            await trigger.click();
            await menu.getByRole("link", { name: /security/i }).press("Enter");
            await expect(menu).toBeHidden();
            await expect(page).toHaveURL(/#security$/);
            await expect(page.locator("#security h2")).toBeInViewport();
            await page.goBack();
            await expect(page).toHaveURL(/#features$/);
            await expect(page.locator("#features h2")).toBeInViewport();
        });

        await page.setViewportSize(MOBILE);
        await unlock.click();
        await page.waitForURL("**/unlock");
        await page.goBack();
        await create.click();
        await page.waitForURL("**/new-user");
        await expect(page.getByTestId("generate-button")).toBeVisible();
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

    test("the second statement reuses the tags and splits from the first", async ({ page }) => {
        const start = new Date("2026-01-01T12:00:00Z");
        await page.clock.install({ time: start });
        await page.clock.pauseAt(new Date(start.getTime() + 5000));
        await page.goto("/");
        await expect(page.getByRole("button", { name: "Pause household preview" })).toBeEnabled();
        const grid = page.getByRole("table", { name: /paid transactions/i });
        const purchases = grid.getByRole("rowheader");
        await test.step("start empty, then import two untagged payments", async () => {
            await expect(purchases).toHaveCount(0);
            await page.clock.runFor(3400);
            await expect(purchases).toHaveCount(2);
            await expect(grid.getByText("+ Tag")).toHaveCount(2);
        });
        await test.step("tag and split the first statement", async () => {
            await page.clock.runFor(13000);
            await expect(
                grid.getByRole("row", { name: /Fresh Market.*Alex.*Groceries.*60%.*40%.*120/ })
            ).toBeVisible();
            await expect(page.getByText("Rules saved for matching purchases")).toBeVisible();
        });
        await test.step("see three new rows fill in automatically", async () => {
            await page.clock.runFor(5100);
            await expect(purchases).toHaveCount(5);
            await expect(grid.getByText("+ Tag")).toHaveCount(3);
            await page.clock.runFor(3000);
            await expect(
                grid.getByRole("row", { name: /Fresh Market.*Sam.*Groceries.*60%.*40%/ })
            ).toHaveCount(2);
            await expect(
                grid.getByRole("row", { name: /City Power.*Sam.*Electricity.*50%.*50%/ })
            ).toHaveCount(1);
            await expect(page.getByText("Sam owes Alex")).toContainText("$39.00");
        });
    });

    test("explores the household balance and encryption on a narrow phone", async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 750 });
        await page.goto("/");
        await test.step("pause and resume the household preview", async () => {
            await page.getByRole("button", { name: "Pause household preview" }).click();
            await page.getByRole("button", { name: "Play household preview" }).click();
        });
        await test.step("respect reduced motion", async () => {
            await page.emulateMedia({ reducedMotion: "reduce" });
            await expect(
                page.getByRole("button", { name: "Play household preview" })
            ).toBeVisible();
        });
        await test.step("keep the balance visible without an expanding panel", async () => {
            const balance = page.getByText("Sam owes Alex");
            await expect(balance).toContainText("$39.00");
            const preview = page.getByRole("figure").filter({ has: balance });
            const height = await preview.evaluate((node) => node.clientHeight);
            await balance.click();
            expect(await preview.evaluate((node) => node.clientHeight)).toBe(height);
        });
        await test.step("follow each path without horizontal scrolling", async () => {
            const diagram = page.locator("#security figure");
            for (const [name, algorithm] of [
                ["Live", "XChaCha20"],
                ["Unlock", "WebAuthn"],
                ["Share", "X25519"],
                ["Sync", "Ed25519"]
            ] as const) {
                const button = diagram.getByRole("button", { name });
                await button.click();
                await expect(button).toHaveAttribute("aria-pressed", "true");
                await expect(diagram).toContainText(algorithm);
                await expect(diagram.getByRole("listitem")).toHaveCount(3);
                for (const figure of await page.locator("main figure").all()) {
                    expect(await figure.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
                        true
                    );
                }
            }
        });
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
