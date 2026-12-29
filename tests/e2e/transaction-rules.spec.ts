/**
 * E2E Test: Transaction rule inspector (HS-007 / P17C, grouped rules)
 *
 * Journey-style tests for rule matching, grouping and drift in the stable transaction inspector.
 * The inspector shows one shared rule editor per rule winning a field on the active row, and adds
 * no automation descendants to virtual transaction rows. Description-alias rules apply only to
 * imported transactions, so every scenario imports CSV rows whose exact description matches a rule.
 */

import { expect, type Page, test } from "@playwright/test";

import {
    activateTransactionEditor,
    addTagToRow,
    createNewIdentity,
    createTag,
    expectTransactionCellDisplay,
    goToAutomations,
    goToImportNew,
    goToTags,
    goToTxDescriptions,
    inspectorRuleCard,
    inspectorRuleCards,
    openTransactionInspector,
    stableTransactionRow,
    transactionGridCell
} from "./helpers";

const DESCRIPTION = "COFFEE SHOP 123";

/** Create a description alias via the Tx Descriptions page so a rule can target it. */
async function createAlias(page: Page, name: string): Promise<void> {
    await goToTxDescriptions(page);
    await page.getByRole("button", { name: /add alias/i }).click();
    const nameInput = page.getByPlaceholder(/enter alias name/i);
    await nameInput.waitFor({ state: "visible", timeout: 3000 });
    await nameInput.fill(name);
    await page.getByRole("button", { name: /^add alias$/i }).click();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
}

/** Create a descriptionAlias field rule mapping an exact description to an existing alias. */
async function createDescriptionAliasRule(
    page: Page,
    input: { readonly description: string; readonly aliasName: string }
): Promise<void> {
    await goToAutomations(page);
    await page.getByTestId("new-rule-btn").click();
    await expect(page.getByRole("group", { name: "New rule" })).toBeVisible();
    await page.getByLabel(/exact description text/i).fill(input.description);
    await page.getByRole("combobox", { name: "Add action" }).click();
    await page.getByRole("option", { name: "Description", exact: true }).click();
    await page.getByTestId("rule-alias").click();
    await page.getByRole("option", { name: input.aliasName, exact: true }).click();
    await page.getByTestId("rule-save").click();
    await expect(
        page.getByTestId("rule-list").getByRole("button").filter({ hasText: input.description })
    ).toHaveCount(1);
}

/** Import one transaction per row via an inline CSV buffer, landing on /transactions. */
async function importRows(
    page: Page,
    rows: ReadonlyArray<{ readonly date: string; readonly description: string }>
): Promise<void> {
    await goToImportNew(page);
    await page.locator('input[type="file"]').setInputFiles({
        name: "transaction-rules.csv",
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

test.describe("Transaction rule inspector", () => {
    test("matching cell edits group automatically and respect a subsequent split", async ({
        page
    }) => {
        test.setTimeout(60_000);
        await createNewIdentity(page);
        await goToTags(page);
        await createTag(page, { name: "Dining" });
        await createTag(page, { name: "Work" });
        await importRows(page, [
            { date: "2026-07-01", description: DESCRIPTION },
            { date: "2026-07-02", description: DESCRIPTION }
        ]);

        const rows = page.getByTestId("transaction-row");
        const row = await stableTransactionRow(rows.first());
        const other = await stableTransactionRow(rows.nth(1));
        const inspector = await openTransactionInspector(page);
        const descriptionRule = inspectorRuleCard(inspector, "descriptionAlias");
        const applyAll = async (field: "descriptionAlias" | "tags") => {
            const pending = inspector.getByTestId(`pending-reach-${field}`);
            await pending.getByRole("radio", { name: "All matching" }).click();
            await pending.getByRole("button", { name: "Apply now" }).click();
            await expect(pending).toHaveCount(0, { timeout: 3_000 });
        };

        await test.step("rename the imported description and add a tag with the same reach", async () => {
            const editor = await activateTransactionEditor(row, "description");
            await editor.fill("Coffee");
            await editor.press("Enter");
            await transactionGridCell(row, "date").click();
            await applyAll("descriptionAlias");
            await expect(other.getByTestId("description-display")).toHaveText("Coffee");

            const tags = transactionGridCell(row, "tags");
            await tags.click();
            const search = page.getByPlaceholder("Search tags...");
            await search.fill("din");
            await search.press("Space");
            await expect(search).toHaveValue("");
            await search.press("Enter");
            await expect(tags).toBeFocused();
            await expectTransactionCellDisplay(row, "tags", "Dining");
            await applyAll("tags");
            await expectTransactionCellDisplay(other, "tags", "Dining");
            await expect(inspectorRuleCards(inspector)).toHaveCount(1);
            await expect(descriptionRule).toHaveAttribute(
                "data-automation-field",
                "descriptionAlias tags"
            );
        });

        await test.step("split the tag action and keep it separate when editing tags again", async () => {
            await descriptionRule
                .getByRole("button", { name: "Split Tags into its own rule" })
                .click();
            await descriptionRule.getByRole("button", { name: "Confirm split" }).click();
            await expect(inspectorRuleCards(inspector)).toHaveCount(2);

            await addTagToRow(page, row, "Work");
            await applyAll("tags");
            await expectTransactionCellDisplay(other, "tags", "Work");
            await expect(other.getByTestId("description-display")).toHaveText("Coffee");
            await expect(inspectorRuleCards(inspector)).toHaveCount(2);
            await expect(descriptionRule).toHaveAttribute(
                "data-automation-field",
                "descriptionAlias"
            );
            await expect(inspectorRuleCard(inspector, "tags")).toHaveAttribute(
                "data-automation-field",
                "tags"
            );
        });

        await test.step("combine the two actions again without changing the rows", async () => {
            await inspector.getByRole("button", { name: "Combine rules" }).click();
            await expect(inspectorRuleCards(inspector)).toHaveCount(1);
            await expect(descriptionRule).toHaveAttribute(
                "data-automation-field",
                "descriptionAlias tags"
            );
            await expectTransactionCellDisplay(other, "tags", "Work");
            await expect(other.getByTestId("description-display")).toHaveText("Coffee");
        });
    });

    test("a grouped rule applies to matching rows and splits without changing them", async ({
        page
    }) => {
        test.setTimeout(120_000);
        await createNewIdentity(page);
        await goToTags(page);
        await createTag(page, { name: "Coffee" });
        await createTag(page, { name: "Dining" });
        await createAlias(page, "Coffee");
        await createDescriptionAliasRule(page, { description: DESCRIPTION, aliasName: "Coffee" });
        await importRows(page, [
            { date: "2026-07-01", description: DESCRIPTION },
            { date: "2026-07-02", description: DESCRIPTION }
        ]);

        const row = await stableTransactionRow(page.getByTestId("transaction-row").first());
        const otherRow = await stableTransactionRow(page.getByTestId("transaction-row").nth(1));
        const descriptionCell = transactionGridCell(row, "description");
        const descriptionDisplay = row.getByTestId("description-display");
        const descriptionEditor = row.getByTestId("description-editable");
        const inspector = await openTransactionInspector(page);
        await descriptionCell.click();
        const rule = inspectorRuleCard(inspector, "descriptionAlias");

        await test.step("the imported rule is visible only in the active transaction inspector", async () => {
            await expect(descriptionCell).toHaveAttribute("data-cell-content", "display");
            await expect(descriptionDisplay).toHaveText("Coffee");
            await expect(descriptionEditor).toHaveCount(0, { timeout: 3_000 });
            await expect(rule).toBeVisible();
            await expect(rule.getByTestId("field-rule-editor")).toBeVisible();
            // The stored key is shown, never edited, from a transaction.
            await expect(rule.getByTestId("rule-description")).toHaveText(DESCRIPTION);
            await expect(rule.getByRole("textbox", { name: /exact description/i })).toHaveCount(0, {
                timeout: 3_000
            });
            await expect(rule.getByTestId("transaction-rule-drift")).toHaveCount(0, {
                timeout: 3_000
            });
            await expect(rule.getByTestId("rule-apply-this-descriptionAlias")).toHaveCount(0, {
                timeout: 3_000
            });
            await expect(row.getByTestId("field-rule-editor")).toHaveCount(0, { timeout: 3_000 });
        });

        await test.step("closing and reopening retains the stable existing-rule card", async () => {
            await page.getByTestId("transaction-inspector-toggle").click();
            await expect(inspector).toBeHidden();
            await page.getByTestId("transaction-inspector-toggle").click();
            await expect(inspector).toBeVisible();
            await expect(rule).toBeVisible();
        });

        await test.step("editing the description leaves inspector-owned rule controls mounted", async () => {
            await descriptionCell.focus();
            await descriptionCell.press("Enter");
            await expect(descriptionCell).toHaveAttribute("data-cell-content", "editor");
            await expect(descriptionEditor).toHaveValue("Coffee");
            await expect(descriptionEditor).toBeFocused();
            await expect(rule).toBeVisible();

            await page.keyboard.press("Escape");
            await expect(descriptionCell).toHaveAttribute("data-cell-content", "display");
            await expect(descriptionEditor).toHaveCount(0, { timeout: 3_000 });
            await expect(descriptionDisplay).toHaveText("Coffee");
            await expect(descriptionCell).toBeFocused();
            await expect(rule).toBeVisible();
        });

        await test.step("add a second output to the matching rule before splitting it", async () => {
            await rule.getByRole("combobox", { name: "Add action" }).click();
            await page.getByRole("option", { name: "Tags", exact: true }).click();
            await rule
                .getByRole("group", { name: "Tags to apply" })
                .getByRole("button", { name: "Coffee" })
                .click();
            await expect(rule.getByTestId("rule-population")).toContainText("2 transactions");
            await rule.getByTestId("rule-save").click();
        });

        await test.step("both outputs of the one rule now apply to another matching row", async () => {
            await expect(inspectorRuleCards(inspector)).toHaveCount(1);
            await expect(rule).toHaveAttribute("data-automation-field", "descriptionAlias tags");
            await expectTransactionCellDisplay(otherRow, "tags", "Coffee");
            await expect(otherRow.getByTestId("description-display")).toHaveText("Coffee");
        });

        await test.step("Split is withheld while the rule card's draft has an unsaved edit", async () => {
            // Query by test id: while the Select's listbox is open Radix hides the rest of the page
            // from the accessibility tree, which a role query would read as Split being gone.
            const splitButtons = rule.locator('[data-testid^="rule-split-"]');
            const tagMode = rule.getByTestId("rule-tag-mode");
            const listbox = page.getByRole("listbox");
            await expect(splitButtons).toHaveCount(2);

            await expect(rule.getByRole("button", { name: "Done editing Tags" })).toBeVisible();
            await tagMode.click();
            await page.getByRole("option", { name: "Set tags (clear existing)" }).click();
            await expect(listbox).toHaveCount(0, { timeout: 3_000 });
            await expect(tagMode).toContainText("Set tags");
            await expect(splitButtons).toHaveCount(0, { timeout: 3_000 });

            await tagMode.click();
            await page.getByRole("option", { name: "Add tags" }).click();
            await expect(listbox).toHaveCount(0, { timeout: 3_000 });
            await expect(tagMode).toContainText("Add tags");
            await expect(splitButtons).toHaveCount(2);
            await rule.getByRole("button", { name: "Done editing Tags" }).click();
        });

        await test.step("splitting tags out previews two rules and writes only on confirm", async () => {
            await rule.getByRole("button", { name: "Split Tags into its own rule" }).click();
            const preview = rule.getByRole("group", { name: "Split preview" });
            await expect(preview).toBeVisible();
            await expect(inspectorRuleCards(inspector)).toHaveCount(1);

            await preview.getByRole("button", { name: "Confirm split" }).click();
            await expect(inspectorRuleCards(inspector)).toHaveCount(2);
            await expect(inspectorRuleCard(inspector, "tags")).toHaveAttribute(
                "data-automation-field",
                "tags"
            );
            // A split changes no transaction.
            await expectTransactionCellDisplay(row, "tags", "Coffee");
            await expect(descriptionDisplay).toHaveText("Coffee");
        });

        await test.step("an edit makes a separate exception and leaves the alias alone", async () => {
            await addTagToRow(page, row, "Dining");
            const pending = inspector.getByTestId("pending-reach-tags");
            await pending.getByRole("radio", { name: "Only this transaction" }).click();
            await pending.getByRole("button", { name: "Apply now" }).click();
            await expect(descriptionDisplay).toHaveText("Coffee");
            await expect(transactionGridCell(otherRow, "tags")).not.toContainText("Dining");
            await expect(inspectorRuleCards(inspector)).toHaveCount(2);
        });
    });
});
