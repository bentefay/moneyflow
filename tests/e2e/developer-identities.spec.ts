import { expect, test } from "@playwright/test";

import { awaitVaultPersistence, clearSession, readActiveVaultId } from "./helpers";
import { observeIdentityRequests, readSessionPubkeyHash } from "./helpers/auth";

// The developer API returns local test credentials. Avoid retaining response bodies.
test.use({ trace: "off" });

test("developer identities reopen the same user and vault, then forget only the saved entry", async ({
    page
}) => {
    test.skip(!process.env.MONEYTAG_DEV_DIR, "Requires an isolated development identity library");
    test.setTimeout(90000);
    observeIdentityRequests(page);
    const name = "Dev " + crypto.randomUUID().slice(0, 8);
    const renamed = name + " renamed";
    const trigger = page.getByRole("button", { name: "Developer identities" });
    const dialog = page.getByRole("dialog");
    const lock = async () => {
        await page.getByTestId("add-transaction-button").waitFor();
        await awaitVaultPersistence(page);
        await clearSession(page);
    };
    const openLibrary = async () => {
        await page.goto("/unlock");
        await trigger.click();
        await expect(dialog.getByRole("textbox", { name: "Search identities" })).toBeFocused();
    };
    const menu = async (label: string, action: string) => {
        await dialog.getByRole("button", { name: "Options for " + label }).click();
        await page.getByRole("menuitem", { name: action }).click();
    };

    await test.step("create an identity using the ordinary unlock flow", async () => {
        await page.setViewportSize({ width: 320, height: 620 });
        await openLibrary();
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await trigger.click();
        await dialog.getByRole("button", { name: "Create identity" }).click();
        await dialog.getByLabel("Name", { exact: true }).fill(name);
        await dialog.getByRole("button", { name: "Create and open" }).click();
        await page.waitForURL("**/transactions");
    });
    const user = await readSessionPubkeyHash(page);
    const vault = await readActiveVaultId(page);
    await test.step("rename, search and reopen", async () => {
        await lock();
        await openLibrary();
        await menu(name, "Rename");
        await dialog.getByLabel("Name", { exact: true }).fill(renamed);
        await dialog.getByRole("button", { name: "Save changes" }).click();
        const search = dialog.getByLabel("Search identities");
        const button = dialog.getByRole("button", { name: "Open " + renamed });
        await expect(button).toBeVisible();
        await search.fill("absent-" + name);
        await expect(button).toHaveCount(0);
        await search.fill(name);
        await button.click();
        await page.waitForURL("**/transactions");
        expect(await readSessionPubkeyHash(page)).toBe(user);
        expect(await readActiveVaultId(page)).toBe(vault);
    });

    await test.step("confirm clipboard access, forget, and restore through import", async () => {
        await lock();
        // Isolate the real system clipboard. No test phrase leaves this page.
        await page.addInitScript(() => {
            let text = "";
            Object.defineProperty(navigator, "clipboard", {
                value: {
                    writeText: async (value: string) => {
                        text = value;
                    },
                    readText: async () => text
                }
            });
        });
        await openLibrary();
        await menu(renamed, "Copy recovery phrase");
        expect(await page.evaluate(async () => !(await navigator.clipboard.readText()))).toBe(true);
        await dialog.getByRole("button", { name: "Copy phrase" }).click();
        await expect(dialog.getByRole("status")).toHaveText("Recovery phrase copied.");
        await menu(renamed, "Forget");
        await dialog.getByRole("button", { name: "Forget" }).click();
        await expect(dialog.getByRole("button", { name: "Open " + renamed })).toHaveCount(0);
        await dialog.getByRole("button", { name: "Import identity" }).click();
        await dialog.getByLabel("Name", { exact: true }).fill(name);
        const field = dialog.getByTestId("recovery-phrase-credential");
        await expect(field).toHaveAttribute("autocomplete", "off");
        await dialog.getByTestId("seed-word-input-0").evaluate(async (el) => {
            const event = new ClipboardEvent("paste", {
                bubbles: true,
                clipboardData: new DataTransfer()
            });
            event.clipboardData?.setData("text/plain", await navigator.clipboard.readText());
            el.dispatchEvent(event);
        });
        await dialog.getByRole("button", { name: "Import and open" }).click();
        await page.waitForURL("**/transactions");
        expect(await readSessionPubkeyHash(page)).toBe(user);
        expect(await readActiveVaultId(page)).toBe(vault);
    });
    await lock();
    await openLibrary();
    await menu(name, "Forget");
    await dialog.getByRole("button", { name: "Forget" }).click();
    await expect(dialog.getByRole("button", { name: "Open " + name })).toHaveCount(0);
});
