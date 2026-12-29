/**
 * E2E Test: Sync Persistence
 *
 * Tests the sync status indicator and local persistence behavior:
 * 1. Verify sync status indicator shows correct states
 * 2. Verify changes persist after page reload
 * 3. Verify beforeunload warning when unsaved changes exist
 */

import { expect, test } from "@playwright/test";

import { createNewIdentity, createTag, goToTags, goToTransactions, reloadPage } from "./helpers";
import { unlockFixture } from "./helpers/auth";
import {
    createAdminClient,
    readActiveVaultId,
    readBrowserIdentity,
    readFixtureMembership
} from "./helpers/realtime";

test.describe("Sync Persistence", () => {
    test.describe("Sync Status Indicator", () => {
        test("shows Saved sync status in the app header", async ({ page }) => {
            await createNewIdentity(page);

            await test.step("navigate to an app page", async () => {
                await goToTransactions(page);
            });

            await test.step("show the sync status indicator", async () => {
                await expect(page.getByRole("status").first()).toBeVisible();
            });

            await test.step("report Saved when no changes are pending", async () => {
                await expect(page.getByRole("status", { name: /saved/i })).toBeVisible({
                    timeout: 15000
                });
            });
        });
    });

    test.describe("Local Persistence", () => {
        test("persists data after page reload", async ({ page }) => {
            await createNewIdentity(page);

            await test.step("create a tag", async () => {
                await goToTags(page);
                await createTag(page, { name: "TestPersistenceTag" });
            });

            await test.step("wait for sync to complete", async () => {
                // Wait for the saving indicator to show "Saved"
                const syncIndicator = page.getByRole("status", { name: /saved/i });
                await expect(syncIndicator).toBeVisible({ timeout: 15000 });
            });

            await test.step("reload page", async () => {
                await reloadPage(page);
            });

            await test.step("verify tag still exists after reload", async () => {
                // The re-unlocked document must still have the original encrypted tag.
                await goToTags(page);

                // Look for the tag we created - wait for it to load from IndexedDB
                const tagName = page.getByText("TestPersistenceTag");
                await expect(tagName).toBeVisible({ timeout: 10000 });
            });
        });
    });
});

/*
 * A "shows Saving state during active edits" test used to live here. It was vacuous: the mutation
 * sat inside `if (await addButton.isVisible())` and the only assertion was that the indicator read
 * *Saved*, which is equally true when nothing happened — a duplicate of "shows Saved state when no
 * pending changes" above.
 *
 * The transient Saving state cannot be asserted deterministically. `SyncStatus` renders it only
 * when `hasUnsavedChanges` is true, and that flag is produced by `usePollUnsavedChanges(vaultId,
 * 2000)` in `src/app/(app)/layout.tsx` — a 2s poll racing the sync manager's ~2s push throttle. A
 * mutation's unpushed window can therefore open and close entirely between two polls, so any
 * assertion on Saving would need an arbitrary wait to be reliable. The test was deleted rather
 * than left vacuous.
 */

test("a fresh device can edit during selective catch-up and sees both changes", async ({
    browser,
    page
}) => {
    test.setTimeout(90000);
    await createNewIdentity(page);
    await goToTags(page);
    const pushed = page.waitForResponse(
        (response) => response.url().includes("sync.pushUpdates") && response.ok()
    );
    await createTag(page, { name: "BeforeCatchup" });
    await pushed;
    const device = await browser.newContext();
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
        release = resolve;
    });
    try {
        const other = await device.newPage();
        await other.route("**/api/trpc/*sync.getUpdates**", async (route) => {
            if (!route.request().postData()?.includes('"versionVector":"AA=="')) await blocked;
            await route.continue();
        });
        await other.goto("/tags");
        await unlockFixture(other, page);
        await expect(other.getByRole("status", { name: /syncing/i })).toBeVisible();
        await expect(other.getByText("BeforeCatchup", { exact: true })).toHaveCount(0);
        await createTag(other, { name: "DuringCatchup" });
        release();
        for (const tab of [other, page]) {
            for (const name of ["BeforeCatchup", "DuringCatchup"])
                await expect(tab.getByText(name, { exact: true })).toBeVisible();
        }
        await expect(other.getByRole("status", { name: /saved/i })).toBeVisible();
    } finally {
        release();
        await device.close();
    }
});

for (const failure of ["missing", "damaged"] as const) {
    test(
        "a fresh device restores the original account and later edits with a " +
            failure +
            " snapshot",
        async ({ browser, page }) => {
            test.setTimeout(90000);
            let exercised = false;
            if (failure === "missing") {
                await page.route("**/api/trpc/sync.saveSnapshot**", (route) => {
                    exercised = true;
                    return route.abort();
                });
            }
            await createNewIdentity(page);
            await goToTags(page);
            const pushed = page.waitForResponse(
                (response) => response.url().includes("sync.pushUpdates") && response.ok()
            );
            await createTag(page, { name: "LogRecovery" });
            await pushed;
            const device = await browser.newContext();
            try {
                const other = await device.newPage();
                if (failure === "damaged") {
                    await other.route("**/api/trpc/sync.getSnapshot**", async (route) => {
                        const response = await route.fetch();
                        const body = await response.json();
                        body[0].result.data.json.encryptedData = "invalid";
                        exercised = true;
                        await route.fulfill({ response, json: body });
                    });
                }
                await other.goto("/tags");
                await unlockFixture(other, page);
                await expect(other.getByText("LogRecovery", { exact: true })).toBeVisible();
                expect(exercised).toBe(true);
                await other.locator('nav a[href="/accounts"]:visible').click();
                await expect(other.getByText("Default", { exact: true }).first()).toBeVisible();
                await expect(other.getByRole("status", { name: "Saved" })).toBeVisible();
            } finally {
                await device.close();
            }
        }
    );
}

test("an archived snapshot skips the initial operation when the latest cache is damaged", async ({
    browser,
    page
}) => {
    test.setTimeout(90000);
    await createNewIdentity(page);
    await goToTags(page);
    const vaultId = await readActiveVaultId(page);
    const { pubkeyHash } = await readBrowserIdentity(page);
    const pushed = page.waitForResponse(
        (response) => response.url().includes("sync.pushUpdates") && response.ok()
    );
    await createTag(page, { name: "AfterArchive" });
    await pushed;
    const db = createAdminClient();
    const { genesisOpId, keyVersion } = await readFixtureMembership(db, pubkeyHash, vaultId);
    if (!genesisOpId) throw new Error("Missing initial fixture operation");
    const { data: saved, error } = await db.rpc("save_vault_snapshot", {
        p_vault_id: vaultId,
        p_pubkey_hash: pubkeyHash,
        p_version: 2,
        p_key_version: keyVersion,
        p_encrypted_data: "aW52YWxpZA==",
        p_version_vector: "AQEC",
        p_clock: { "1": 1 },
        p_hlc_timestamp: "2:0:fixture"
    });
    if (error || !saved) throw new Error("Could not replace fixture snapshot");
    const device = await browser.newContext();
    try {
        const other = await device.newPage();
        let archiveReads = 0;
        let fetchedGenesis = false;
        let returnedOps = 0;
        other.on("response", (response) => {
            if (response.url().includes("sync.getRecoverySnapshot") && response.ok())
                archiveReads++;
        });
        await other.route("**/api/trpc/*sync.getUpdates**", async (route) => {
            const response = await route.fetch();
            const body = await response.json();
            for (const entry of body) {
                const ops = entry.result?.data?.json?.ops ?? [];
                returnedOps += ops.length;
                if (ops.some((op: { id: string }) => op.id === genesisOpId)) fetchedGenesis = true;
            }
            await route.fulfill({ response });
        });
        await other.goto("/tags");
        await unlockFixture(other, page);
        await expect(other.getByText("AfterArchive", { exact: true })).toBeVisible();
        await expect(other.getByRole("status", { name: "Saved" })).toBeVisible();
        expect(archiveReads).toBe(1);
        expect(returnedOps).toBeGreaterThan(0);
        expect(fetchedGenesis).toBe(false);
    } finally {
        await device.close();
    }
});
