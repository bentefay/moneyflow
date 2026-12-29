/**
 * E2E Test: inspector rule-creation controls (HS-007 / UR-009)
 *
 * Changing a rule-backed transaction field with no matching rule publishes controller-owned creation
 * controls in the stable transaction inspector. These journeys assert editor-finalization boundaries,
 * proposal persistence, automatic owner-exit application, and the resulting changes to other matching
 * transactions.
 */

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
    activateTransactionEditor,
    addTagToRow,
    allocationGridCell,
    createNewIdentity,
    expectTransactionCellDisplay,
    goToImportNew,
    goToPeople,
    goToTags,
    goToTransactions,
    inspectorRuleCard,
    openTransactionInspector,
    rowsWithDisplayedDescription,
    stableTransactionRow,
    transactionGridCell
} from "./helpers";
import { addPerson, addTransaction, DEFAULT_PERSON_NAME } from "./helpers/settlement";

const MATCHING_DESCRIPTION = "COFFEE SHOP 123";

/** Create a tag via the Tags page so a tag change has something to apply. */
async function createTag(page: Page, name: string): Promise<void> {
    await goToTags(page);
    await page.getByRole("button", { name: /add tag/i }).click();
    const nameInput = page.getByPlaceholder(/enter tag name/i);
    await nameInput.waitFor({ state: "visible", timeout: 3000 });
    await nameInput.fill(name);
    await page.getByRole("button", { name: /^add tag$/i }).click();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
}

/** Import one transaction per row via an inline CSV buffer, landing on /transactions. */
async function importRows(
    page: Page,
    rows: ReadonlyArray<{ readonly date: string; readonly description: string }>
): Promise<void> {
    await goToImportNew(page);
    await page.locator('input[type="file"]').setInputFiles({
        name: "rule-creation-controls.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
            [
                "Date,Description,Amount",
                ...rows.map(({ date, description }, index) =>
                    [date, description, `-${index + 1}.00`].join(",")
                )
            ].join("\n")
        )
    });
    await page.getByRole("tab", { name: /Columns/i }).click();
    await page.getByRole("button", { name: /Auto-detect/i }).click();
    await expect(page.getByText(/All required fields mapped/i)).toBeVisible();
    await page.getByRole("tab", { name: /Account/i }).click();
    await page.locator("#account-select").click();
    await page.getByRole("option", { name: /Default/i }).click();
    const importButton = page.getByRole("button", {
        name: new RegExp(`Import ${rows.length} Transactions`, "i")
    });
    await expect(importButton).toBeEnabled();
    await importButton.click();
    await expect(page).toHaveURL(/\/transactions/);
}

/** The rows whose resting description display carries an exact value, in table order. */
function rowsWithDescription(page: Page, description: string = MATCHING_DESCRIPTION): Locator {
    return rowsWithDisplayedDescription(page, description);
}

test("rule reach follows the matching transaction timeline", async ({ page }) => {
    test.setTimeout(180_000);
    await createNewIdentity(page);
    for (const tag of ["work", "home", "food", "coffee"]) await createTag(page, tag);
    const imported = (date: string) => ({ date, description: MATCHING_DESCRIPTION });
    await importRows(page, [
        imported("2026-07-02"),
        imported("2026-07-25"),
        imported("2026-08-03"),
        { date: "2026-07-01", description: "BOOKSTORE 99" }
    ]);
    const inspector = await openTransactionInspector(page);
    const pending = inspector.getByTestId("pending-reach-tags");
    const tags = (row: Locator) => transactionGridCell(row, "tags");
    const focus = async (row: Locator) => transactionGridCell(row, "date").click();
    const choose = async (name: string) => pending.getByRole("radio", { name }).click();
    const apply = async () => pending.getByRole("button", { name: "Apply now" }).click();
    const only = async () => {
        await choose("Only this transaction");
        await apply();
    };
    const c = await stableTransactionRow(rowsWithDescription(page).nth(0));
    const b = await stableTransactionRow(rowsWithDescription(page).nth(1));
    const a = await stableTransactionRow(rowsWithDescription(page).nth(2));
    const removeTag = async (row: Locator, name: string, replacement?: string) => {
        await activateTransactionEditor(row, "tags");
        await page.getByRole("option", { name, exact: true }).click();
        if (replacement) await page.getByRole("option", { name: replacement, exact: true }).click();
        await focus(row);
        await expect(tags(row)).not.toContainText(name);
    };
    const card = inspectorRuleCard(inspector, "tags");
    await test.step("E1 keep work on B alone", async () => {
        await addTagToRow(page, b, "work");
        await expect(pending.getByRole("checkbox", { name: /automatically/ })).not.toBeChecked();
        await only();
        await expect(tags(a)).not.toContainText("work");
        await expect(tags(c)).not.toContainText("work");
    });
    await test.step("E2 keep home on A separately", async () => {
        await addTagToRow(page, a, "home");
        await expect(pending.getByRole("radio", { name: "Only this transaction" })).toBeChecked();
        await apply();
        await expect(tags(b)).toContainText("work");
    });
    await test.step("E3 widen B from 25 July", async () => {
        await focus(b);
        await card.getByRole("radio", { name: "From this date" }).click();
        await expect(card.getByLabel("Reach start date")).toHaveValue("2026-07-25");
        await expect(card.getByTestId("rule-population")).toContainText("1 transaction");
        await card.getByTestId("rule-save").click();
        await expect(tags(c)).toContainText("work");
        await expect(tags(a)).toContainText("home");
    });
    await test.step("E4 import an earlier row outside the dated rule", async () => {
        await importRows(page, [
            imported("2026-06-01"),
            { date: "2026-06-02", description: "EARLY CONTROL" }
        ]);
        await expect(rowsWithDescription(page)).toHaveCount(4);
        await expect(tags(rowsWithDescription(page).last())).not.toContainText("work");
    });
    const june = await stableTransactionRow(rowsWithDescription(page).last());
    await test.step("E5 import a later row inside the dated rule", async () => {
        await importRows(page, [
            imported("2026-08-10"),
            { date: "2026-08-11", description: "LATE CONTROL" }
        ]);
        await expect(rowsWithDescription(page)).toHaveCount(5);
        await expect(tags(rowsWithDescription(page).first())).toContainText("work");
    });
    const august = await stableTransactionRow(rowsWithDescription(page).first());
    await openTransactionInspector(page);
    await test.step("E6 widen to all and preserve A", async () => {
        await focus(b);
        await card.getByRole("radio", { name: "All matching" }).click();
        await card.getByTestId("rule-save").click();
        await expect(tags(june)).toContainText("work");
        await expect(tags(a)).not.toContainText("work");
    });
    await test.step("E7 removing work from C records an empty exception", async () => {
        await removeTag(c, "work");
        await only();
        await expect(card.getByTestId("transaction-rule-drift")).toHaveCount(0);
        await expect(tags(b)).toContainText("work");
    });
    await test.step("E8 change A from home to food", async () => {
        await removeTag(a, "home", "food");
        await only();
        await expect(tags(a)).toContainText("food");
    });
    await test.step("E9 clearing A keeps the exception", async () => {
        await removeTag(a, "food");
        await only();
        await expect(card).toBeVisible();
        await expect(card.getByTestId("transaction-rule-drift")).toHaveCount(0);
    });
    await test.step("E10 deleting June hides its exception", async () => {
        await addTagToRow(page, june, "food");
        await only();
        await focus(june);
        await page.keyboard.press("ControlOrMeta+Backspace");
        await page
            .getByTestId("delete-transactions-dialog")
            .getByRole("button", { name: "Delete" })
            .click();
        await expect(june).toHaveCount(0);
    });
    await test.step("E11 an alias on B offers extension on C", async () => {
        const editor = await activateTransactionEditor(b, "description");
        await editor.fill("Coffee");
        await expect(inspector.getByTestId("rule-live-preview")).toBeVisible();
        await editor.press("Enter");
        await focus(b);
        const alias = inspector.getByTestId("pending-reach-descriptionAlias");
        await expect(alias.getByRole("radio", { name: "Only this transaction" })).toBeChecked();
        await alias.getByRole("button", { name: "Apply now" }).click();
        await focus(c);
        await expect(
            inspector.getByRole("button", { name: /Extend to this transaction/ })
        ).toBeVisible();
    });
    await test.step("E12 add the Coffee alias to the wide rule and split it back out", async () => {
        await focus(b);
        await inspector.getByTestId("rule-fold").click();
        for (const row of [a, b, c, august])
            await expect(row.getByTestId("description-display")).toHaveText("Coffee");
        await card.getByRole("button", { name: "Split Description into its own rule" }).click();
        await card.getByRole("button", { name: "Confirm split" }).click();
        await expect(
            inspectorRuleCard(inspector, "descriptionAlias").getByTestId("rule-reach-all")
        ).toBeChecked();
        await expect(card.getByTestId("rule-reach-all")).toBeChecked();
        for (const row of [a, b, c, august])
            await expect(row.getByTestId("description-display")).toHaveText("Coffee");
    });
    await test.step("E14 all and automatic update the wide rule on row exit", async () => {
        await addTagToRow(page, august, "coffee");
        await choose("All matching");
        await pending.getByRole("checkbox", { name: /automatically/ }).click();
        await expect(pending.getByTestId("rule-automatic")).toBeChecked();
        await expect(tags(b)).not.toContainText("coffee");
        await focus(b);
        await expect(tags(b)).toContainText("coffee");
        await expect(tags(a)).not.toContainText("coffee");
        await expect(tags(c)).not.toContainText("coffee");
    });
    await test.step("E15 a later version propagates a removal and governs a future import", async () => {
        await removeTag(august, "work");
        await choose("From this date");
        await focus(b);
        await expect(tags(b)).toContainText("work");
        await importRows(page, [
            imported("2026-08-20"),
            { date: "2026-08-21", description: "CONTROL" }
        ]);
        await expect(tags(rowsWithDescription(page, "Coffee").first())).toContainText("coffee");
        await expect(tags(rowsWithDescription(page, "Coffee").first())).not.toContainText("work");
    });
    await test.step("E16 replace two exceptions on an explicit Apply", async () => {
        await openTransactionInspector(page);
        await addTagToRow(page, b, "home");
        await choose("All matching");
        await pending.getByRole("checkbox", { name: /automatically/ }).click();
        await pending.getByRole("checkbox", { name: /Also replace 2 exceptions/ }).click();
        await apply();
        for (const row of [a, b, c]) await expect(tags(row)).toContainText("home");
        await expect(tags(august)).not.toContainText("home");
    });
});

test.describe("Pending rule reach", () => {
    test("changing a person percentage offers to create a rule spanning the whole set", async ({
        page
    }) => {
        await createNewIdentity(page);
        await goToPeople(page);
        await addPerson(page, "Alex");
        await importRows(page, [
            { date: "2026-07-01", description: MATCHING_DESCRIPTION },
            { date: "2026-07-02", description: MATCHING_DESCRIPTION }
        ]);

        const inspector = await openTransactionInspector(page);
        const proposal = inspector.getByTestId("pending-reach-allocation");
        const firstRow = rowsWithDescription(page).first();

        await test.step("editing one person's column surfaces the creation controls", async () => {
            const allocationCell = await allocationGridCell(firstRow, DEFAULT_PERSON_NAME);
            await expect(allocationCell).toHaveAttribute("data-cell-content", "display");
            await allocationCell.dblclick();
            await expect(allocationCell).toHaveAttribute("data-cell-content", "editor");
            const allocation = firstRow.getByRole("textbox", {
                name: `${DEFAULT_PERSON_NAME} allocation percentage`
            });
            await allocation.fill("60");
            await transactionGridCell(firstRow, "date").click();
            await expect(allocationCell).toHaveAttribute("data-cell-content", "display");
            await expect(allocation).toHaveCount(0, { timeout: 3_000 });
            await expect(allocationCell).toContainText("60%");

            await expect(proposal).toBeVisible();

            await expect(proposal.getByTestId("rule-tag-mode")).toHaveCount(0, {
                timeout: 3_000
            });
        });

        await test.step("confirming with update all applies the whole percentage set to the other row", async () => {
            await proposal.getByRole("radio", { name: "All matching" }).click();
            await proposal.getByRole("button", { name: "Apply now" }).click();

            await expect(proposal).toHaveCount(0, { timeout: 3_000 });
            const secondRow = rowsWithDescription(page).nth(1);
            const allocationCell = await allocationGridCell(secondRow, DEFAULT_PERSON_NAME);
            await expect(allocationCell).toHaveAttribute("data-cell-content", "display");
            await expect(allocationCell).toContainText("60%");
        });

        await test.step("a second person's percentage leaves a set worth proposing", async () => {
            const alexCell = await allocationGridCell(firstRow, "Alex");
            await alexCell.dblclick();
            const alex = firstRow.getByRole("textbox", { name: "Alex allocation percentage" });
            await alex.fill("40");
            await transactionGridCell(firstRow, "date").click();
            await expect(alexCell).toContainText("40%");
            await expect(proposal).toBeVisible();
            await proposal.getByRole("radio", { name: "Only this transaction" }).click();
            await proposal.getByRole("button", { name: "Apply now" }).click();
            await expect(proposal).toHaveCount(0, { timeout: 3_000 });
        });

        await test.step("a range clear is cleanup: it proposes nothing and undoes as one step", async () => {
            const secondRow = rowsWithDescription(page).nth(1);
            const firstMe = await allocationGridCell(firstRow, DEFAULT_PERSON_NAME);
            const secondMe = await allocationGridCell(secondRow, DEFAULT_PERSON_NAME);
            await firstMe.click();
            await secondMe.click({ modifiers: ["Shift"] });
            await expect(firstMe).toBeFocused();
            await page.keyboard.press("Backspace");

            await expect(firstMe).toHaveText(/^Explicit: not stored/);
            await expect(secondMe).toHaveText(/^Explicit: not stored/);
            // Alex's 40% is left, which a one-cell edit would turn into a proposal.
            await expect(proposal).toHaveCount(0, { timeout: 3_000 });

            await page.keyboard.press("ControlOrMeta+z");
            await expect(firstMe).toContainText("60%");
            await expect(secondMe).toContainText("60%");
        });

        await test.step("Delete on one percentage is an ordinary edit and proposes like typing", async () => {
            const meCell = await allocationGridCell(firstRow, DEFAULT_PERSON_NAME);
            await meCell.click();
            await expect(meCell).toBeFocused();
            await page.keyboard.press("Delete");

            await expect(meCell).toHaveAttribute("data-cell-content", "display");
            await expect(meCell).toHaveText(/^Explicit: not stored/);
            await expect(proposal).toBeVisible();
        });
    });

    test("a manual row offers a tag rule but never a description-alias rule", async ({ page }) => {
        // Frozen `:268-270` + `:294-295`: description rules do not apply to manually created rows,
        // which carry no imported description text; tag and percentage rules do.
        await createNewIdentity(page);
        await createTag(page, "Coffee");
        await goToTransactions(page);
        await addTransaction(page, { description: "MANUAL COFFEE", amount: "-4.50" });

        const row = rowsWithDescription(page, "MANUAL COFFEE");
        const inspector = await openTransactionInspector(page);
        await addTagToRow(page, row, "Coffee");

        await expect(inspector.getByTestId("pending-reach-tags")).toBeVisible();
        await expect(inspector.getByTestId("pending-reach-descriptionAlias")).toHaveCount(0, {
            timeout: 3_000
        });
    });
});

test.describe("Proposal publication and inspector persistence", () => {
    test("the proposal waits for the tag picker to close and survives inspector close/reopen", async ({
        page
    }) => {
        await createNewIdentity(page);
        await createTag(page, "Coffee");
        await importRows(page, [{ date: "2026-07-01", description: MATCHING_DESCRIPTION }]);

        const row = rowsWithDescription(page).first();
        const inspector = await openTransactionInspector(page);
        const proposal = inspector.getByTestId("pending-reach-tags");
        const searchInput = page.getByPlaceholder("Search tags...");

        await activateTransactionEditor(row, "tags");
        await expect(searchInput).toBeVisible({ timeout: 15_000 });
        await page.getByRole("option", { name: "Coffee", exact: true }).click();

        await test.step("while the picker is still open the proposal stays out of its way", async () => {
            await expect(searchInput).toBeVisible();
            await expect(proposal).toHaveCount(0, { timeout: 3_000 });
        });

        await test.step("closing the picker surfaces the proposal", async () => {
            // Click elsewhere in the row rather than pressing Escape: the picker's Escape handler is
            // bound to its search input, and focus has already left that input by this point, so
            // Escape does not reach it. That is a pre-existing defect in the cell, outside UR-009.
            await transactionGridCell(row, "date").click();
            await expect(searchInput).toHaveCount(0, { timeout: 3_000 });
            await expectTransactionCellDisplay(row, "tags", "Coffee");
            await expect(proposal).toBeVisible();
        });

        await test.step("the mounted proposal survives inspector close and reopen", async () => {
            await page.getByTestId("transaction-inspector-toggle").click();
            await expect(inspector).toBeHidden();
            await expect(proposal).toHaveCount(1);
            await expect(page.getByTestId("transaction-inspector-automation-badge")).toBeVisible();
            await page.getByTestId("transaction-inspector-toggle").click();
            await expect(inspector).toBeVisible();
            await expect(proposal).toBeVisible();
        });

        await test.step("the restored proposal controls remain operable", async () => {
            await proposal.getByRole("radio", { name: "All matching" }).click();
            await expect(proposal.getByRole("button", { name: "Apply now" })).toBeEnabled();
        });
    });
});
