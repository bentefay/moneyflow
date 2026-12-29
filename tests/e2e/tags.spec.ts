/**
 * E2E Test: Tags Management
 *
 * Journey-style tests that validate complete user flows rather than
 * isolated features. This minimizes setup overhead (identity creation)
 * while still covering all critical functionality.
 */

import { expect, test } from "@playwright/test";

import { createNewIdentity, createTag, goToTags, goToTransactions } from "./helpers";

test.describe("Tags", () => {
    test("CRUD journey: create, edit, delete tags with cancel operations", async ({ page }) => {
        await createNewIdentity(page);
        await goToTags(page);

        await test.step("page loads correctly with empty state", async () => {
            await expect(page.getByRole("heading", { name: "Tags", level: 1 })).toBeVisible();
            await expect(page.getByRole("button", { name: /add tag/i })).toBeVisible();
            await expect(page.getByTestId("catalog-example")).toBeVisible();
        });

        await test.step("cancel add form without creating tag", async () => {
            await page.getByRole("button", { name: /add tag/i }).click();
            await expect(page.getByPlaceholder(/enter tag name/i)).toBeVisible();
            await page.getByRole("button", { name: /cancel/i }).click();
            await expect(page.getByPlaceholder(/enter tag name/i)).not.toBeVisible();
        });

        await test.step("create root tag", async () => {
            await createTag(page, { name: "Expenses" });
            await expect(page.getByText("Expenses", { exact: true })).toBeVisible();
            await expect(page.getByTestId("catalog-example")).not.toBeVisible();
        });

        await test.step("create transfer tag with badge", async () => {
            await createTag(page, { name: "Internal Transfer", isTransfer: true });
            await expect(page.getByText("Internal Transfer", { exact: true })).toBeVisible();
            const transferBadges = page.locator("text=Transfer");
            await expect(transferBadges.first()).toBeVisible();
        });

        await test.step("edit tag name", async () => {
            await page.getByText("Expenses", { exact: true }).press("Enter");
            const input = page.getByRole("textbox", { name: "Tag name" });
            await input.fill("Monthly Expenses");
            await input.press("Enter");
            await expect(page.getByText("Monthly Expenses", { exact: true })).toBeVisible();
            await expect(page.getByText("Expenses", { exact: true })).not.toBeVisible();
        });

        await test.step("cancel edit preserves original value", async () => {
            await page.getByText("Monthly Expenses", { exact: true }).click();
            const nameInput = page.getByPlaceholder(/tag name/i);
            await nameInput.clear();
            await nameInput.fill("Should Not Save");
            await nameInput.press("Escape");
            await expect(page.getByText("Monthly Expenses", { exact: true })).toBeVisible();
            await expect(page.getByText("Should Not Save", { exact: true })).not.toBeVisible();
        });

        await test.step("edit colour and transfer independently of the name", async () => {
            const row = page.locator('[data-tag-name="Monthly Expenses"]');
            const trigger = row.getByRole("button", { name: /change color/i });
            await trigger.click();
            const next = page
                .getByRole("button", { name: /select color/i, pressed: false })
                .first();
            const color = await next.evaluate((el) => el.style.backgroundColor);
            await next.click();
            await expect(trigger).toHaveCSS("background-color", color);
            const transfer = row.getByRole("checkbox", { name: "Transfer" });
            await transfer.check();
            await expect(transfer).toBeChecked();
            await transfer.uncheck();
            await expect(transfer).not.toBeChecked();
            await expect(row.getByRole("textbox")).toHaveCount(0);
        });

        await test.step("delete requires double-click confirmation", async () => {
            await createTag(page, { name: "Temporary Tag" });
            await expect(page.getByText("Temporary Tag", { exact: true })).toBeVisible();

            const tempTagRow = page.locator('[data-tag-name="Temporary Tag"]');
            await tempTagRow.hover();
            const deleteBtn = tempTagRow.getByRole("button", { name: /delete/i });

            // First click should NOT delete
            await deleteBtn.click();
            await expect(page.getByText("Temporary Tag", { exact: true })).toBeVisible();

            // Second click confirms
            await deleteBtn.click();
            await expect(page.getByText("Temporary Tag", { exact: true })).not.toBeVisible();
        });
    });

    test("hierarchy journey: parent-child relationships and circular reference prevention", async ({
        page
    }) => {
        await createNewIdentity(page);
        await goToTags(page);

        await test.step("create hierarchy: Food > Groceries > Organic", async () => {
            await createTag(page, { name: "Food" });
            await expect(page.getByText("Food", { exact: true })).toBeVisible();

            await createTag(page, { name: "Groceries", parentName: "Food" });
            await expect(page.getByText("Groceries", { exact: true })).toBeVisible();
            await expect(page.getByText(/parent.*food/i)).toBeVisible();

            await createTag(page, { name: "Organic", parentName: "Groceries" });
            await expect(page.getByText("Organic", { exact: true })).toBeVisible();
            await expect(page.getByText(/parent.*groceries/i)).toBeVisible();
        });

        await test.step("add parent to existing root tag", async () => {
            await createTag(page, { name: "Standalone" });
            const row = page.locator('[data-tag-name="Standalone"]');
            await row.getByRole("combobox").click();
            await page.getByRole("option", { name: "Food", exact: true }).click();
            await expect(row.getByRole("combobox")).toContainText("Food");
            await expect(page.getByText("Standalone", { exact: true })).toBeVisible();
        });

        await test.step("prevent circular reference by excluding descendants from parent options", async () => {
            const parentSelect = page.locator('[data-tag-name="Food"]').getByRole("combobox");
            await parentSelect.click();

            // Groceries and Organic are descendants, should NOT be options
            await expect(page.getByRole("option", { name: "Groceries" })).not.toBeVisible();
            await expect(page.getByRole("option", { name: "Organic" })).not.toBeVisible();

            // Close the dropdown first (press Escape)
            await page.keyboard.press("Escape");

            await expect(parentSelect).toBeFocused();
        });
    });

    test("navigation: sidebar link works", async ({ page }) => {
        await createNewIdentity(page);
        // Navigate to a different page first (settings is where new users land)
        await goToTransactions(page);

        // Click Tags in sidebar
        await page.getByRole("link", { name: /tags/i }).click();

        await expect(page).toHaveURL(/\/tags/);
        await expect(page.getByRole("heading", { name: "Tags", level: 1 })).toBeVisible();
    });
});
