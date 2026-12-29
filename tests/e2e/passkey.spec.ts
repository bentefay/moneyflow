/**
 * E2E Test: WebAuthn PRF Passkey Journeys
 *
 * These tests drive a REAL WebAuthn ceremony against Chromium's CDP virtual authenticator with
 * the PRF extension enabled. The PRF output, the wrap/unwrap and the server verification are all
 * genuine; only the authenticator hardware is virtual.
 *
 * Note on scope: a virtual authenticator cannot prove the behaviour of specific physical hardware
 * (a security key, or a platform authenticator such as iCloud Keychain). Every assertion here is
 * about the application's protocol and UI, not about vendor hardware.
 */

import { expect, type Page, test } from "@playwright/test";

import { deriveKeysFromSeed, initCrypto } from "@/lib/crypto/keypair";
import { mnemonicToMasterSeed } from "@/lib/crypto/seed";

import {
    awaitVaultPersistence,
    confirmRecoveryPhrase,
    createNewIdentity,
    enterSeedPhrase,
    extractSeedPhrase,
    fillRecoveryPhraseCredential,
    readActiveVaultId
} from "./helpers";
import { observeIdentityRequests, readSessionPubkeyHash } from "./helpers/auth";
import {
    addSecondAuthenticator,
    addVirtualAuthenticator,
    readServerIdentityFootprint,
    removeAuthenticatorById,
    removeVirtualAuthenticator,
    type VirtualAuthenticator
} from "./helpers/passkey";

/**
 * The public BIP39 English test vector. It is checksum-valid and derives a well-known identity
 * that is nobody's real vault, which is exactly why it is the right probe for a phrase gate.
 */
const PUBLIC_BIP39_VECTOR =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

/**
 * Complete passkey-only account creation from the new-user page.
 *
 * The recovery phrase step is not optional decoration: a passkey-only vault whose phrase was
 * never shown has no second unlock factor, and the phrase cannot be reconstructed afterwards.
 */
async function createAccountWithPasskey(page: Page): Promise<string[]> {
    await page.goto("/new-user");
    await page.getByTestId("passkey-create-button").click();

    await page.getByTestId("passkey-backup-phrase").waitFor({ state: "visible", timeout: 20000 });
    await page.getByRole("button", { name: /click to reveal/i }).click();
    const words = await extractSeedPhrase(page);

    await page.getByTestId("passkey-phrase-confirm-checkbox").check();
    await page.getByTestId("passkey-phrase-continue-button").click();
    await expect(page.getByTestId("verify-phrase-back")).toBeVisible();
    await expect(page.getByTestId("recovery-phrase-credential")).toBeFocused();
    await expect(page.getByTestId(/^seed-word-input-/)).toHaveCount(12);
    await page.getByTestId("verify-phrase-back").click();
    await page.getByRole("button", { name: /click to reveal/i }).click();
    expect((await extractSeedPhrase(page)).join(" ") === words.join(" ")).toBe(true);
    await page.getByTestId("passkey-phrase-confirm-checkbox").check();
    await page.getByTestId("passkey-phrase-continue-button").click();
    await confirmRecoveryPhrase(page, words.join(" "));
    await page.waitForURL("**/settings", { timeout: 20000 });

    return words;
}

/** Unlock an existing identity with a registered passkey. */
async function unlockWithPasskey(page: Page): Promise<void> {
    await awaitVaultPersistence(page);
    await page.goto("/unlock");
    await page.getByTestId("passkey-unlock-button").click();
}

/**
 * Add a passkey from an unlocked session.
 *
 * The recovery phrase is required here by design: the master secret is never held in session
 * storage, so minting a new unlock factor demands proof of the existing root factor.
 */
async function addPasskeyFromSettings(
    page: Page,
    seedWords: string[],
    expectedCount: number
): Promise<void> {
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("add-passkey-button").click();
    await expect(page.getByTestId("recovery-phrase-credential")).toBeFocused();
    await page.getByTestId("recovery-phrase-credential").fill(seedWords.join(" "));
    await page.getByTestId("confirm-add-passkey-button").click();
    await expect(page.getByTestId("passkey-credential-row")).toHaveCount(expectedCount, {
        timeout: 20000
    });
}

test.describe("Passkey", () => {
    let authenticator: VirtualAuthenticator;

    test.beforeEach(async ({ page }) => {
        authenticator = await addVirtualAuthenticator(page);
        observeIdentityRequests(page);
        await page.goto("/");
        await page.evaluate(() => {
            sessionStorage.clear();
            localStorage.clear();
        });
    });

    test.afterEach(async () => {
        await removeVirtualAuthenticator(authenticator);
    });

    test("creation offers passkey and recovery phrase as two equal OR-separated options", async ({
        page
    }) => {
        await page.goto("/new-user");

        await test.step("both branches are present and reachable", async () => {
            await expect(page.getByTestId("passkey-create-button")).toBeVisible();
            await expect(page.getByTestId("generate-button")).toBeVisible();
        });

        await test.step("the OR divider is semantic, not a decorative glyph", async () => {
            const divider = page.getByTestId("credential-choice-divider");
            await expect(divider).toBeVisible();
            // A separator must expose its role so it is not a silent visual-only cue.
            await expect(divider).toHaveAttribute("role", "separator");
            await expect(divider).toHaveAccessibleName(/or/i);
        });

        await test.step("passkey-only loss is explained BEFORE the credential is created", async () => {
            await expect(page.getByTestId("passkey-loss-warning")).toBeVisible();
        });
    });

    test("passkey-only creation, then unlock by passkey, keeps the same vault identity", async ({
        page
    }) => {
        let createdHash = "";

        await test.step("create an account with only a passkey", async () => {
            await createAccountWithPasskey(page);
            createdHash = await readSessionPubkeyHash(page);
            expect(createdHash).toMatch(/^[0-9a-f]{64}$/);
        });

        await test.step("a refresh locks the vault until the passkey is verified again", async () => {
            await expect(page.getByTestId("passkey-credential-row")).toHaveCount(1);
            expect(
                await page.evaluate(
                    () =>
                        sessionStorage.getItem("moneyflow_session") === null &&
                        localStorage.getItem("moneyflow_session") === null
                )
            ).toBe(true);
            await awaitVaultPersistence(page);
            await page.reload();
            await expect(page.getByTestId("passkey-unlock-button")).toBeVisible();
            await page.getByTestId("passkey-unlock-button").click();
            await page.waitForURL("**/settings", { timeout: 20000 });
            await expect(page.getByTestId("passkey-credential-row")).toHaveCount(1);
        });

        await test.step("the unlocked identity is byte-identical to the created one", async () => {
            expect(await readSessionPubkeyHash(page)).toBe(createdHash);
        });
    });

    test("dismissing the passkey picker leaves the vault closed", async ({ page }) => {
        await page.goto("/unlock");
        // Isolate the browser prompt from account creation and server verification.
        await page.route(/passkey\.startAuthentication/, (route) => {
            const json = {
                challengeId: crypto.randomUUID(),
                options: { challenge: "YWJjZA", userVerification: "required" }
            };
            return route.fulfill({ json: [{ result: { data: { json } } }] });
        });
        const picker = Promise.withResolvers<void>();
        const dismiss = Promise.withResolvers<void>();
        await page.exposeFunction("waitForDismissal", () => {
            picker.resolve();
            return dismiss.promise;
        });
        await page.evaluate(() => {
            const original = navigator.credentials.get;
            navigator.credentials.get = async () => {
                navigator.credentials.get = original;
                if ("waitForDismissal" in window && typeof window.waitForDismissal === "function") {
                    await window.waitForDismissal();
                }
                throw new DOMException("Cancelled", "NotAllowedError");
            };
        });
        const button = page.getByTestId("passkey-unlock-button");
        await button.click();
        await picker.promise;
        await expect(button).toBeDisabled();
        expect(await page.getByTestId("unlock-transition").count()).toBe(0);
        dismiss.resolve();
        await expect(page.getByTestId("passkey-error")).toBeVisible();
        await expect(button).toBeEnabled();
        expect(await page.getByTestId("unlock-transition").count()).toBe(0);
    });

    test("switching from another vault by passkey waits for its own data without reloading", async ({
        page
    }) => {
        test.setTimeout(60000);
        await createAccountWithPasskey(page);
        await awaitVaultPersistence(page);
        const original = await readActiveVaultId(page);
        const lock = async () => {
            await page.getByRole("button", { name: "Lock", exact: true }).click();
            await page.waitForURL("**/unlock");
            await expect(page.getByTestId("passkey-unlock-button")).toBeEnabled();
        };
        await lock();
        await createNewIdentity(page);
        await awaitVaultPersistence(page);
        expect(await readActiveVaultId(page)).not.toBe(original);
        await lock();
        const documentStart = await page.evaluate(() => performance.timeOrigin);
        const gate = Promise.withResolvers<void>();
        await page.route(/vault\.list/, async (route) => {
            await gate.promise;
            await route.continue();
        });
        const transition = page.getByTestId("unlock-transition");
        try {
            await page.getByTestId("passkey-unlock-button").click();
            await page.waitForURL("**/transactions");
            await expect(transition).toHaveAttribute("data-stage", "pending");
            await expect(page.getByTestId("add-transaction-button")).toHaveCount(0);
        } finally {
            gate.resolve();
        }
        await expect(transition).toHaveCount(0);
        await expect(page.getByTestId("add-transaction-button")).toBeVisible();
        expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
        expect(await readActiveVaultId(page)).toBe(original);
    });

    test("a vault key that cannot be opened closes the iris and permits a reduced-motion retry", async ({
        page
    }) => {
        test.setTimeout(60000);
        await createAccountWithPasskey(page);
        await awaitVaultPersistence(page);
        await page.getByRole("button", { name: "Lock", exact: true }).click();
        await page.waitForURL("**/unlock");
        await page.route(/vault\.get/, async (route) => {
            const response = await route.fetch();
            const body = (await response.text()).replace(
                /"encryptedVaultKey":"[^"]+"/g,
                '"encryptedVaultKey":"invalid"'
            );
            await route.fulfill({ response, body });
        });
        await page.getByTestId("passkey-unlock-button").click();
        await expect(page.getByText("Couldn’t load your vault. Please try again.")).toBeVisible({
            timeout: 30000
        });
        await expect(page).toHaveURL(/\/unlock$/);
        expect(await page.evaluate(() => sessionStorage.getItem("moneyflow_session") == null)).toBe(
            true
        );
        await page.unroute(/vault\.get/);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.getByTestId("passkey-unlock-button").click();
        await expect(page.getByTestId("add-transaction-button")).toBeVisible();
        await expect(page.getByTestId("unlock-transition")).toHaveCount(0);
    });

    test("a passkey added to a recovery identity unlocks the SAME identity", async ({ page }) => {
        let recoveryHash = "";
        let seedWords: string[] = [];

        await test.step("create an identity with a recovery phrase", async () => {
            seedWords = await createNewIdentity(page);
            recoveryHash = await readSessionPubkeyHash(page);
        });

        await test.step("add a passkey from the unlocked session", async () => {
            await addPasskeyFromSettings(page, seedWords, 1);
        });

        await test.step("unlocking by passkey yields the identity created by the phrase", async () => {
            await unlockWithPasskey(page);
            await page.waitForURL("**/transactions", { timeout: 20000 });
            expect(await readSessionPubkeyHash(page)).toBe(recoveryHash);
        });

        await test.step("the recovery phrase still unlocks the same identity too", async () => {
            await awaitVaultPersistence(page);
            await page.goto("/unlock");
            await fillRecoveryPhraseCredential(page, seedWords.join(" "));
            await page.getByTestId("unlock-button").click();
            await page.waitForURL("**/transactions", { timeout: 20000 });
            expect(await readSessionPubkeyHash(page)).toBe(recoveryHash);
        });
    });

    test("multiple passkeys each unlock the same identity, and revocation is scoped", async ({
        page
    }) => {
        const seedWords = await createNewIdentity(page);
        const originalHash = await readSessionPubkeyHash(page);

        await test.step("register a credential on each of two devices", async () => {
            await addPasskeyFromSettings(page, seedWords, 1);

            // A genuinely separate device: excludeCredentials rightly stops the same
            // authenticator registering twice.
            const secondDeviceId = await addSecondAuthenticator(authenticator);
            try {
                await addPasskeyFromSettings(page, seedWords, 2);
            } finally {
                await removeAuthenticatorById(authenticator, secondDeviceId);
            }
        });

        await test.step("revoking one credential leaves the other working", async () => {
            await page.getByTestId("revoke-passkey-button").last().click();
            await page.getByTestId("confirm-revoke-button").click();
            await expect(page.getByTestId("passkey-credential-row")).toHaveCount(1, {
                timeout: 20000
            });

            await unlockWithPasskey(page);
            await page.waitForURL("**/transactions", { timeout: 20000 });
            expect(await readSessionPubkeyHash(page)).toBe(originalHash);
        });
    });

    test("a removed authenticator cannot unlock, and the recovery route stays open", async ({
        page
    }) => {
        const seedWords = await createNewIdentity(page);
        await addPasskeyFromSettings(page, seedWords, 1);

        await test.step("destroy the authenticator's credentials", async () => {
            await removeVirtualAuthenticator(authenticator);
            authenticator = await addVirtualAuthenticator(page);
        });

        await test.step("passkey unlock fails visibly rather than hanging or half-signing-in", async () => {
            await awaitVaultPersistence(page);
            await page.goto("/unlock");
            await page.getByTestId("passkey-unlock-button").click();
            await expect(page.getByTestId("passkey-error")).toBeVisible({ timeout: 20000 });
            await expect(page).toHaveURL(/\/unlock/);
        });

        await test.step("the user is never trapped: the phrase still unlocks", async () => {
            await fillRecoveryPhraseCredential(page, seedWords.join(" "));
            await page.getByTestId("unlock-button").click();
            await page.waitForURL("**/transactions", { timeout: 20000 });
        });
    });

    test("no PRF output, master secret or phrase ever leaves the browser", async ({ page }) => {
        const transmitted: string[] = [];
        page.on("request", (request) => {
            transmitted.push(`${request.url()} ${request.postData() ?? ""}`);
        });
        const consoleMessages: string[] = [];
        page.on("console", (message) => consoleMessages.push(message.text()));

        const words = await createAccountWithPasskey(page);
        await unlockWithPasskey(page);
        await page.waitForURL("**/transactions", { timeout: 20000 });

        await test.step("no private identity material appears in traffic, logs or browser storage", async () => {
            const persisted = await page.evaluate(() =>
                [localStorage, sessionStorage].flatMap((storage) =>
                    Object.keys(storage).map((key) => storage.getItem(key) ?? "")
                )
            );
            await initCrypto();
            const phrase = words.join(" ");
            const seed = await mnemonicToMasterSeed(phrase);
            const keys = deriveKeysFromSeed(seed);
            try {
                const privateValues = [
                    phrase,
                    ...[seed, keys.signing.privateKey, keys.encryption.privateKey].map((value) =>
                        Buffer.from(value).toString("base64")
                    )
                ];
                // Compare inside the runner so a failed assertion cannot print private material.
                const exposed = [...transmitted, ...consoleMessages, ...persisted, page.url()].some(
                    (trace) => privateValues.some((value) => trace.includes(value))
                );
                expect(exposed).toBe(false);
                expect(
                    transmitted.some(
                        (trace) => trace.includes('"prf"') || trace.includes("prf.results")
                    )
                ).toBe(false);
                expect(persisted.some((value) => /wrappedSecret|masterSeed/.test(value))).toBe(
                    false
                );
                expect(new URL(page.url()).search).toBe("");
            } finally {
                seed.fill(0);
                keys.signing.privateKey.fill(0);
                keys.encryption.privateKey.fill(0);
            }
        });
    });

    test("the passkey option is hidden with an explanation when WebAuthn is unavailable", async ({
        page
    }) => {
        await removeVirtualAuthenticator(authenticator);

        await page.addInitScript(() => {
            Object.defineProperty(navigator, "credentials", {
                configurable: true,
                get: () => undefined
            });
        });

        await page.goto("/unlock");

        await expect(page.getByTestId("passkey-unsupported-notice")).toBeVisible({
            timeout: 20000
        });
        await expect(page.getByTestId("passkey-unlock-button")).toHaveCount(0);
        // The recovery route must remain fully usable - never a dead end.
        await expect(page.getByTestId("recovery-phrase-credential")).toBeVisible();

        authenticator = await addVirtualAuthenticator(page);
    });

    test("a cancelled ceremony leaves the user on a usable page with no partial state", async ({
        page
    }) => {
        await page.goto("/new-user");

        // A cancelled ceremony is what the browser reports when the user dismisses the
        // system prompt. It must surface as a recoverable error, not a stuck spinner.
        await removeVirtualAuthenticator(authenticator);
        await page.getByTestId("passkey-create-button").click();

        const pubkeyHash = await readSessionPubkeyHash(page);

        await test.step("the failure is surfaced and both controls become usable again", async () => {
            await expect(page.getByTestId("passkey-error")).toBeVisible({ timeout: 20000 });
            await expect(page).toHaveURL(/\/new-user/);
            await expect(page.getByTestId("generate-button")).toBeEnabled();
            // The busy flag must be released, or the passkey branch is a one-shot dead end.
            await expect(page.getByTestId("passkey-create-button")).toBeEnabled();
        });

        await test.step("the session installed for the ceremony was torn down again", async () => {
            expect(
                await page.evaluate(
                    () =>
                        sessionStorage.getItem("moneyflow_session") === null &&
                        localStorage.getItem("moneyflow_session") === null
                )
            ).toBe(true);
        });

        await test.step("the attempted identity owns no server row of any kind", async () => {
            // The exact orphan review-01 reproduced: an identity with a vault and no passkey.
            const footprint = await readServerIdentityFootprint(pubkeyHash);
            expect(footprint.users).toBe(0);
            expect(footprint.vaultMemberships).toBe(0);
            expect(footprint.passkeyCredentials).toBe(0);
        });

        await test.step("the recovery branch still works after the failed attempt", async () => {
            authenticator = await addVirtualAuthenticator(page);
            await page.getByTestId("generate-button").click();
            await expect(page.getByTestId("confirm-checkbox")).toBeVisible({ timeout: 20000 });
        });
    });

    test("a prompt the user never answers is abandoned rather than left spinning", async ({
        page
    }) => {
        // This test waits out the real client-side deadline, so it needs more than the suite
        // default. Shortening the deadline to suit the test would test something else.
        test.setTimeout(180000);

        // The failure review-01 hit in the real app: the ceremony promise never settles, so the
        // hook's cleanup never runs and the button stays on "Waiting for passkey..." forever.
        // `automaticPresenceSimulation: false` reproduces it - the authenticator never responds.
        await removeVirtualAuthenticator(authenticator);
        authenticator = await addVirtualAuthenticator(page, "internal", false);

        await page.goto("/new-user");
        await page.getByTestId("passkey-create-button").click();

        // Longer than the client-side deadline, which is deliberately generous.
        await expect(page.getByTestId("passkey-error")).toBeVisible({ timeout: 120000 });
        await expect(page.getByTestId("passkey-create-button")).toBeEnabled();
        expect(
            await page.evaluate(
                () =>
                    sessionStorage.getItem("moneyflow_session") === null &&
                    localStorage.getItem("moneyflow_session") === null
            )
        ).toBe(true);

        await removeVirtualAuthenticator(authenticator);
        authenticator = await addVirtualAuthenticator(page);
    });

    test("passkey-only creation shows the recovery phrase and it unlocks the same identity", async ({
        page
    }) => {
        const words = await createAccountWithPasskey(page);
        const createdHash = await readSessionPubkeyHash(page);

        await test.step("the phrase shown at creation is a real 12-word phrase", () => {
            expect(words).toHaveLength(12);
        });

        await test.step("that phrase unlocks the identity the passkey created", async () => {
            await awaitVaultPersistence(page);
            await page.goto("/unlock");
            // This step flaked ~1 in 8 full-suite --retries=0 runs under parallel load and was
            // moved to the per-word grid, which fixed it. The mechanism was NOT identified at the
            // time and the reasoning recorded here — "a deterministic product bug would fail every
            // run" — was sound but incomplete: it established the class without the cause, so the
            // same race was left in place at the sibling call sites and duly failed one of them
            // later. It is now known, and `fillRecoveryPhraseCredential` gates against it, so the
            // credential-field path is deterministic and needs no avoidance.
            //
            // Kept on the per-word grid anyway, because that is the gesture a human makes and
            // something should cover it. See `helpers/auth.ts` for the mechanism. (Q-P20B-16.)
            await enterSeedPhrase(page, words, true);
            await page.getByTestId("unlock-button").click();
            await page.waitForURL("**/transactions", { timeout: 20000 });
            expect(await readSessionPubkeyHash(page)).toBe(createdHash);
        });
    });

    test("the last passkey cannot be revoked without proving the recovery phrase", async ({
        page
    }) => {
        const words = await createAccountWithPasskey(page);

        // Account creation's vault writes may still be queued for encryption.
        await awaitVaultPersistence(page);
        await expect(page).toHaveURL(/\/settings$/);
        await expect(page.getByTestId("passkey-credential-row")).toHaveCount(1, { timeout: 20000 });
        await page.getByTestId("revoke-passkey-button").click();

        await test.step("removing the only credential demands the phrase, not just a confirm", async () => {
            await expect(page.getByTestId("last-passkey-phrase-gate")).toBeVisible();
            await expect(page.getByTestId("confirm-revoke-button")).toBeDisabled();
        });

        await test.step("a valid phrase for a DIFFERENT identity is refused", async () => {
            // The public BIP39 all-abandon vector: a real, checksum-valid phrase that derives
            // some other identity. Accepting it would make the gate pure theatre.
            await page
                .getByTestId("last-passkey-phrase-gate")
                .getByTestId("recovery-phrase-credential")
                .fill(PUBLIC_BIP39_VECTOR);
            await page.getByTestId("confirm-revoke-button").click();
            await expect(page.getByTestId("last-passkey-phrase-error")).toBeVisible();
            await expect(page.getByTestId("passkey-credential-row")).toHaveCount(1);
        });

        await test.step("the user's own phrase releases the guard", async () => {
            await page
                .getByTestId("last-passkey-phrase-gate")
                .getByTestId("recovery-phrase-credential")
                .fill(words.join(" "));
            await page.getByTestId("confirm-revoke-button").click();
            await expect(page.getByTestId("passkey-credential-row")).toHaveCount(0, {
                timeout: 20000
            });
        });
    });

    test("passkey unlock is fully operable by keyboard alone", async ({ page }) => {
        await createAccountWithPasskey(page);
        const createdHash = await readSessionPubkeyHash(page);
        await awaitVaultPersistence(page);
        await page.goto("/unlock");

        const passkeyButton = page.getByTestId("passkey-unlock-button");
        await expect(passkeyButton).toBeVisible();
        await expect(passkeyButton).toHaveAccessibleName(/passkey/i);

        const greeting = page.getByRole("heading", { level: 1 });
        expect((await greeting.boundingBox())?.y).toBeLessThan(
            (await passkeyButton.boundingBox())?.y ?? 0
        );
        await passkeyButton.focus();
        await expect(passkeyButton).toBeFocused();
        await page.keyboard.press("Enter");

        await page.waitForURL("**/transactions", { timeout: 20000 });
        expect(await readSessionPubkeyHash(page)).toBe(createdHash);
    });
});
