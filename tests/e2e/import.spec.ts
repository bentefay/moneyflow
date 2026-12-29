/**
 * E2E Test: Import Panel Journey
 *
 * Journey-style test covering the complete CSV/OFX import flow
 * with the new tabbed configuration panel (ImportPanel).
 * Uses test.step() to break complex flows into logical sections.
 *
 * Features tested:
 * - File upload (CSV and OFX)
 * - Side-by-side preview (raw data + parsed preview)
 * - Tabbed configuration (Template, Columns, Format, Duplicates, Account)
 * - Account selection validation
 * - Duplicate detection settings
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import {
    activateTransactionEditor,
    allocationGridCell,
    goToPeople,
    createNewIdentity,
    expectTransactionCellDisplay,
    goToImportNew,
    goToImports,
    goToTransactions,
    reloadPage,
    stableTransactionRow,
    transactionGridCell
} from "./helpers";
import { addPerson, addEmptyTransaction } from "./helpers/settlement";

const XML_OFX_CONTENT = `<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<DTSERVER>20260725120000</DTSERVER>
<LANGUAGE>ENG</LANGUAGE>
</SONRS>
</SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>P15-XML</TRNUID>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<STMTRS>
<CURDEF>USD</CURDEF>
<BANKACCTFROM>
<BANKID>123456789</BANKID>
<ACCTID>P15XML</ACCTID>
<ACCTTYPE>CHECKING</ACCTTYPE>
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260701</DTSTART>
<DTEND>20260725</DTEND>
<STMTTRN>
<TRNTYPE>DEBIT</TRNTYPE>
<DTPOSTED>20260725</DTPOSTED>
<TRNAMT>-4.25</TRNAMT>
<FITID>P15-XML-1</FITID>
<NAME>P15 XML OFX</NAME>
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>95.75</BALAMT>
<DTASOF>20260725</DTASOF>
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`;

/**
 * A SYNTHETIC headerless CSV with the reported file's structure: no header row,
 * `dd/MM/yyyy` dates, every field after the date quoted, two amounts carrying an
 * explicit leading plus, and a quoted description containing a comma.
 *
 * Only the LAST date has a leading field above 12, so the column is day-first
 * but every value before it is ambiguous in isolation.
 */
const HEADERLESS_CSV_CONTENT = [
    '01/07/2026,"-45.00","COFFEE SHOP   MAIN ST",""',
    '02/07/2026,"+69.00","PAYMENT RECEIVED, THANK YOU",""',
    '03/07/2026,"-12.34","GROCERY MART",""',
    '04/07/2026,"-8.20","BUS FARE",""',
    '05/07/2026,"+1250.00","SALARY   JULY",""',
    '06/07/2026,"-99.99","PHONE BILL",""',
    '07/07/2026,"-23.45","PHARMACY LATE NIGHT",""',
    '08/07/2026,"-6.13","PARKING",""',
    '09/07/2026,"-15.75","REFUND DESK",""',
    '10/07/2026,"-64.10","HARDWARE STORE",""',
    '11/07/2026,"-19.41","TAXI   AIRPORT",""',
    '30/06/2026,"-33.07","BAKERY",""'
].join("\n");

/** The six summary counts, read from the labelled stat cards. */
interface SummaryCounts {
    totalRows: number;
    valid: number;
    errors: number;
    duplicates: number;
    oldNew: number;
    oldDuplicates: number;
}

/**
 * Read a stat card's value by its label.
 *
 * The label and value live in sibling spans of one card, so the value is read
 * from the label's parent rather than by position - the cards reflow across
 * breakpoints and a positional locator would be reading the layout, not the
 * count. `exact` matters: "Duplicates (will be marked)" would otherwise also
 * match "Old Duplicates (excluded)".
 */
async function readStatCard(page: Page, label: string): Promise<number> {
    const card = page.getByText(label, { exact: true }).locator("xpath=..");
    await expect(card).toBeVisible({ timeout: 15_000 });
    const text = await card.innerText();
    const value = /(-?\d+)/.exec(text)?.[1];
    expect(value).toBeTruthy();
    return Number(value);
}

/** Read all six summary counts, asserting each label is present. */
async function readSummaryCounts(page: Page): Promise<SummaryCounts> {
    return {
        totalRows: await readStatCard(page, "Total Rows"),
        valid: await readStatCard(page, "Valid"),
        errors: await readStatCard(page, "Errors"),
        duplicates: await readStatCard(page, "Duplicates (will be marked)"),
        oldNew: await readStatCard(page, "Old New (excluded)"),
        oldDuplicates: await readStatCard(page, "Old Duplicates (excluded)")
    };
}

const DROP_COLLISION_MARGIN_PX = 8;

// ============================================================================
// Import-Specific Helpers
// ============================================================================

/**
 * Create a temporary file for testing.
 */
function createTestFile(content: string, extension: string): string {
    const tmpDir = os.tmpdir();
    // Date.now() alone collides: the suite runs 4 workers against one shared tmpdir, so two
    // callers landing in the same millisecond get the same path and the first cleanup unlinks
    // the other's file. The random suffix makes the name unique per call.
    const uniqueName = `test-import-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const filePath = path.join(tmpDir, `${uniqueName}.${extension}`);
    fs.writeFileSync(filePath, content);
    return filePath;
}

/**
 * Create a sample CSV with standard bank format.
 */
function createSampleBankCSV(): string {
    const content = `Date,Description,Amount,Balance
2024-01-15,Coffee Shop,-5.50,1000.00
2024-01-16,Grocery Store,-75.25,924.75
2024-01-17,Direct Deposit,2500.00,3424.75
2024-01-18,Gas Station,-45.00,3379.75
2024-01-19,Restaurant,-32.50,3347.25`;
    return createTestFile(content, "csv");
}

/**
 * Create a sample OFX file.
 */
function createSampleOFX(): string {
    const content = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<DTSERVER>20240120120000
<LANGUAGE>ENG
</SONRS>
</SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>1001
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<STMTRS>
<CURDEF>USD
<BANKACCTFROM>
<BANKID>123456789
<ACCTID>987654321
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20240115
<DTEND>20240120
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20240115
<TRNAMT>-5.50
<FITID>2024011501
<NAME>Coffee Shop
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20240117
<TRNAMT>2500.00
<FITID>2024011701
<NAME>Direct Deposit
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>3347.25
<DTASOF>20240120
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`;
    return createTestFile(content, "ofx");
}

interface BrowserImportFile {
    readonly content: string;
    readonly name: string;
    readonly size?: number;
    readonly type: string;
}

interface ImportDragDispatch {
    readonly connected: boolean;
    readonly defaultPrevented: boolean;
    readonly dispatched: boolean;
    readonly ownerContainsTarget: boolean;
    readonly transferTypes: readonly string[];
}

async function dispatchImportDrag(
    target: Locator,
    eventType: "dragend" | "dragenter" | "dragleave" | "dragover" | "drop",
    files: readonly BrowserImportFile[],
    transactionId?: string
): Promise<ImportDragDispatch> {
    return target.evaluate(
        (element, event) => {
            const dispatchTarget =
                event.transactionId == null
                    ? element
                    : Array.from(
                          element.querySelectorAll<HTMLElement>("[data-transaction-id]")
                      ).find(
                          (candidate) =>
                              candidate.getAttribute("data-transaction-id") === event.transactionId
                      );
            if (dispatchTarget == null) {
                return {
                    connected: false,
                    defaultPrevented: false,
                    dispatched: false,
                    ownerContainsTarget: false,
                    transferTypes: []
                };
            }

            const dataTransfer = new DataTransfer();
            for (const file of event.files) {
                const content = file.size == null ? file.content : new Uint8Array(file.size);
                dataTransfer.items.add(new File([content], file.name, { type: file.type }));
            }
            const dragEvent = new DragEvent(event.eventType, {
                bubbles: true,
                cancelable: true,
                clientX: 1,
                clientY: 1,
                dataTransfer
            });
            dispatchTarget.dispatchEvent(dragEvent);
            return {
                connected: dispatchTarget.isConnected,
                defaultPrevented: dragEvent.defaultPrevented,
                dispatched: true,
                ownerContainsTarget: element.contains(dispatchTarget),
                transferTypes: Array.from(dataTransfer.types)
            };
        },
        { eventType, files, transactionId }
    );
}

async function dispatchImportDragFromCurrentTransactionRow(
    owner: Locator,
    transactionId: string,
    eventType: "dragenter" | "drop",
    files: readonly BrowserImportFile[]
): Promise<void> {
    await expect
        .poll(
            () =>
                owner.evaluate(
                    (element, expectedTransactionId) =>
                        Array.from(element.querySelectorAll("[data-transaction-id]")).some(
                            (candidate) =>
                                candidate.getAttribute("data-transaction-id") ===
                                expectedTransactionId
                        ),
                    transactionId
                ),
            { message: `Wait for current transaction row ${transactionId}` }
        )
        .toBe(true);

    const receipt = await dispatchImportDrag(owner, eventType, files, transactionId);
    expect(receipt).toMatchObject({
        connected: true,
        defaultPrevented: true,
        dispatched: true,
        ownerContainsTarget: true,
        transferTypes: ["Files"]
    });
}

async function expectFloatingWithinVisibleTarget(
    page: Page,
    target: Locator,
    floating: Locator
): Promise<void> {
    const targetBox = await target.boundingBox();
    const floatingBox = await floating.boundingBox();
    if (targetBox == null || floatingBox == null) {
        throw new Error("Missing target or floating geometry");
    }
    const viewport = await page.evaluate(() => ({
        height: window.innerHeight,
        width: window.innerWidth
    }));
    const textBoxes = await floating.evaluate((element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const boxes: Array<{
            readonly bottom: number;
            readonly left: number;
            readonly right: number;
            readonly top: number;
        }> = [];
        for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
            if (!node.textContent?.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of Array.from(range.getClientRects())) {
                boxes.push({
                    bottom: rect.bottom,
                    left: rect.left,
                    right: rect.right,
                    top: rect.top
                });
            }
        }
        return boxes;
    });
    const visible = {
        bottom: Math.min(targetBox.y + targetBox.height, viewport.height),
        left: Math.max(targetBox.x, 0),
        right: Math.min(targetBox.x + targetBox.width, viewport.width),
        top: Math.max(targetBox.y, 0)
    };
    const boxes = [
        {
            bottom: floatingBox.y + floatingBox.height,
            left: floatingBox.x,
            right: floatingBox.x + floatingBox.width,
            top: floatingBox.y
        },
        ...textBoxes
    ];
    const contained = boxes.every(
        (box) =>
            box.left >= visible.left + DROP_COLLISION_MARGIN_PX &&
            box.top >= visible.top + DROP_COLLISION_MARGIN_PX &&
            box.right <= visible.right - DROP_COLLISION_MARGIN_PX &&
            box.bottom <= visible.bottom - DROP_COLLISION_MARGIN_PX
    );

    expect(
        contained,
        JSON.stringify({
            boxes,
            visible
        })
    ).toBe(true);
}

async function measuredContrastRatio(element: Locator): Promise<number> {
    return element.evaluate((node) => {
        const context = document.createElement("canvas").getContext("2d");
        if (context == null) throw new Error("Canvas 2D context unavailable");
        const colorBytes = (color: string): readonly [number, number, number, number] => {
            context.clearRect(0, 0, 1, 1);
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data;
            return [red, green, blue, alpha];
        };
        const styles = getComputedStyle(node);
        const background = colorBytes(styles.backgroundColor);
        const foreground = colorBytes(styles.color);
        const foregroundAlpha = foreground[3] / 255;
        const compositedForeground = [
            foreground[0] * foregroundAlpha + background[0] * (1 - foregroundAlpha),
            foreground[1] * foregroundAlpha + background[1] * (1 - foregroundAlpha),
            foreground[2] * foregroundAlpha + background[2] * (1 - foregroundAlpha)
        ];
        const luminance = (channels: readonly number[]) => {
            const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
                const normalized = channel / 255;
                return normalized <= 0.04045
                    ? normalized / 12.92
                    : ((normalized + 0.055) / 1.055) ** 2.4;
            });
            return red * 0.2126 + green * 0.7152 + blue * 0.0722;
        };
        const foregroundLuminance = luminance(compositedForeground);
        const backgroundLuminance = luminance(background);
        const lighter = Math.max(foregroundLuminance, backgroundLuminance);
        const darker = Math.min(foregroundLuminance, backgroundLuminance);
        return (lighter + 0.05) / (darker + 0.05);
    });
}

// ============================================================================
// Journey Tests
// ============================================================================

test.describe("Import Panel", () => {
    // New vaults infer their default currency from the browser time zone. The imported
    // amount tooltip assertions below use USD on the account that inherits that default.
    test.use({ timezoneId: "America/New_York" });

    test("transaction surface drop transfers one File without plaintext storage and cancel returns", async ({
        page
    }) => {
        await createNewIdentity(page);
        await page.getByRole("link", { name: "Transactions", exact: true }).click();
        await page.getByTestId("transaction-table-toolbar").waitFor();
        const file = {
            content: [
                "Date,Description,Amount",
                ...Array.from(
                    { length: 60 },
                    (_, index) =>
                        `2026-07-25,P15 transaction drop ${String(index).padStart(4, "0")},${index + 1}.00`
                )
            ].join("\n"),
            name: "p15-transaction-drop.csv",
            type: "text/csv"
        };
        const target = page.getByTestId("transaction-import-drop-target");

        await expect(target).toBeVisible();
        await dispatchImportDrag(target, "dragenter", [file]);
        await expect(page.getByTestId("import-drop-overlay")).toBeVisible();
        await dispatchImportDrag(target, "drop", [file]);

        await expect(page).toHaveURL(/\/imports\/new$/);
        await expect(page.getByText(file.name, { exact: true })).toBeVisible();
        const storageLeak = await page.evaluate((syntheticFile) => {
            const values = [
                ...Object.entries(sessionStorage),
                ...Object.entries(localStorage)
            ].flatMap(([key, value]) => [key, value]);
            return values.some(
                (value) =>
                    value.includes(syntheticFile.name) ||
                    value.includes(syntheticFile.content) ||
                    value.includes("pendingImportFile")
            );
        }, file);
        expect(storageLeak).toBe(false);
        expect(page.url()).not.toContain(file.name);
        expect(page.url()).not.toContain("P15");

        await page.getByRole("button", { name: "Cancel" }).click();
        await expect(page).toHaveURL(/\/transactions$/);
        await expect(page.getByTestId("transaction-table-toolbar")).toContainText("0 transactions");
        await page.goBack();
        await expect(page).toHaveURL(/\/imports\/new$/);
        await expect(page.getByTestId("file-dropzone")).toBeVisible();
        await expect(page.getByText(file.name, { exact: true })).toHaveCount(0);
        await page.goBack();
        await expect(page).toHaveURL(/\/transactions$/);

        await dispatchImportDrag(target, "drop", [file]);
        await expect(page).toHaveURL(/\/imports\/new$/);
        await expect(page.getByText(file.name, { exact: true })).toBeVisible();

        await page.getByRole("tab", { name: /Columns/i }).click();
        await page.getByRole("button", { name: /Auto-detect/i }).click();
        await expect(page.getByText(/All required fields mapped/i)).toBeVisible();
        await page.getByRole("tab", { name: /Account/i }).click();
        await page.locator("#account-select").click();
        await page.getByRole("option", { name: /Default/i }).click();
        await page.getByRole("button", { name: /Import 60 Transactions/i }).click();
        await expect(page).toHaveURL(/\/transactions$/);
        await expect(page.getByTestId("transaction-table-toolbar")).toContainText(
            "60 transactions"
        );
        expect(await page.locator("[data-transaction-id]").count()).toBeLessThan(60);

        const firstVirtualRow = page.getByRole("row", {
            name: /P15 transaction drop 0000/
        });
        const transactionScroller = page.getByTestId("transaction-table").locator("..");
        await expect(firstVirtualRow).toBeVisible();
        await dispatchImportDrag(target, "dragenter", [file]);
        await dispatchImportDrag(firstVirtualRow, "dragenter", [file]);
        await expect(page.getByTestId("import-drop-overlay")).toBeVisible();
        await transactionScroller.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await expect(firstVirtualRow).toHaveCount(0);
        await dispatchImportDrag(target, "dragleave", [file]);
        await expect(page.getByTestId("import-drop-overlay")).toHaveCount(0);
        await transactionScroller.evaluate((element) => {
            element.scrollTop = 0;
        });

        const filteredDescription = "P15 transaction drop 0059";
        await page.getByPlaceholder(/Search/i).fill(filteredDescription);
        const filteredRow = await stableTransactionRow(
            page.getByRole("row", { name: new RegExp(filteredDescription) })
        );
        await expect(filteredRow).toBeVisible();
        const filteredTransactionId = await filteredRow.getAttribute("data-transaction-id");
        if (filteredTransactionId == null)
            throw new Error("Filtered transaction row has no stable ID");
        const followUpFile = {
            content: "Date,Description,Amount\n2026-07-25,P15 filtered row drop,99.00",
            name: "p15-filtered-row.csv",
            type: "text/csv"
        };
        await dispatchImportDragFromCurrentTransactionRow(
            target,
            filteredTransactionId,
            "dragenter",
            [followUpFile]
        );
        await expect(page.getByTestId("import-drop-overlay")).toBeVisible();
        await dispatchImportDragFromCurrentTransactionRow(target, filteredTransactionId, "drop", [
            followUpFile
        ]);
        await expect(page).toHaveURL(/\/imports\/new$/);
        await expect(page.getByText(followUpFile.name, { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Cancel" }).click();
        await expect(page).toHaveURL(/\/transactions$/);
        await expect(page.getByTestId("transaction-table-toolbar")).toContainText(
            "60 transactions"
        );
    });

    test("phone imports keep the picker, preview and history actions in view", async ({ page }) => {
        await createNewIdentity(page);
        await page.setViewportSize({ width: 320, height: 760 });
        await goToImports(page);
        const picker = page.getByRole("button", { name: "Import new file" });
        await expect(picker).toBeInViewport({ ratio: 1 });
        const chooser = page.waitForEvent("filechooser");
        await picker.click();
        const name = "householdcheckingstatement012345678901234567890123456789.csv";
        await (
            await chooser
        ).setFiles({
            name,
            mimeType: "text/csv",
            buffer: Buffer.from(
                "Date,Description,Amount\n2026-07-25,Market,1.00\n2026-07-26,Power,-5.00"
            )
        });
        await expect(page.getByText(name, { exact: true })).toBeInViewport({ ratio: 1 });
        const submit = page.getByRole("button", { name: "Import 2 Transactions" });
        await expect(submit).toBeInViewport({ ratio: 1 });
        await submit.click();
        await expect(page).toHaveURL(/\/transactions/);
        await goToImports(page);
        await expect(picker).toBeInViewport({ ratio: 1 });
        const remove = page.getByRole("button", { name: "Delete import " + name });
        await expect(remove).toBeInViewport({ ratio: 1 });
        await remove.click();
        await expect(page.getByRole("alertdialog")).toContainText(name);
        await expect(page.getByTestId("confirm-delete-import")).toBeInViewport({ ratio: 1 });
    });

    test("imports surface overlay is stable for nested and outside drag transitions", async ({
        page
    }) => {
        await createNewIdentity(page);
        await goToImports(page);
        const file = {
            content: "Date,Description,Amount\n2026-07-25,P15 nested drag,1.00",
            name: "p15-nested.csv",
            type: "text/csv"
        };
        const target = page.locator("main > div").first();
        const child = page.getByRole("heading", { name: "Imports", level: 1 });

        await dispatchImportDrag(target, "dragenter", [file]);
        await expect(page.getByText("Drop file to import", { exact: true })).toBeVisible();
        await dispatchImportDrag(child, "dragenter", [file]);
        await dispatchImportDrag(child, "dragleave", [file]);
        await expect(page.getByText("Drop file to import", { exact: true })).toBeVisible();
        await dispatchImportDrag(target, "dragleave", [file]);
        await expect(page.getByText("Drop file to import", { exact: true })).toHaveCount(0);

        await dispatchImportDrag(target, "dragenter", [file]);
        await dispatchImportDrag(page.locator("body"), "dragend", [file]);
        await expect(page.getByTestId("import-drop-overlay")).toHaveCount(0);
        await expect(page).toHaveURL(/\/imports$/);
    });

    test("imports drop rejects invalid payloads before navigation with actionable alerts", async ({
        page
    }) => {
        await createNewIdentity(page);
        await goToImports(page);
        const target = page.locator("main > div").first();
        const valid = {
            content: "Date,Description,Amount\n2026-07-25,P15 valid,1.00",
            name: "p15-valid.csv",
            type: "text/csv"
        };
        const invalidCases = [
            {
                files: [valid, { ...valid, name: "p15-second.csv" }],
                message: /one file at a time/i
            },
            {
                files: [{ content: "", name: "p15-empty.csv", type: "text/csv" }],
                message: /empty/i
            },
            {
                files: [
                    {
                        content: "",
                        name: "p15-large.csv",
                        size: 10 * 1024 * 1024 + 1,
                        type: "text/csv"
                    }
                ],
                message: /10 MiB/i
            },
            {
                files: [
                    {
                        content: "<html>not a bank export</html>",
                        name: "p15-spoofed.csv",
                        type: "text/csv"
                    }
                ],
                message: /content/i
            },
            {
                files: [
                    {
                        content: "%PDF",
                        name: "p15-unsupported.pdf",
                        type: "application/pdf"
                    }
                ],
                message: /CSV, OFX, or QFX/i
            },
            {
                files: [
                    {
                        content: valid.content,
                        name: "p15-mime.csv",
                        type: "image/png"
                    }
                ],
                message: /content type/i
            }
        ];

        for (const invalidCase of invalidCases) {
            const picker = page.getByRole("button", { name: "Import new file" });
            await picker.focus();
            await dispatchImportDrag(target, "dragenter", invalidCase.files);
            await dispatchImportDrag(target, "drop", invalidCase.files);
            await expect(
                page.getByTestId("imports-import-drop-target").getByRole("alert")
            ).toContainText(invalidCase.message);
            await expect(picker).toBeFocused();
            await expect(page).toHaveURL(/\/imports$/);
            await expect(page.getByRole("heading", { name: "Imports", level: 1 })).toBeVisible();
        }
    });

    test("imports surface drops OFX and QFX into preview without implicit import", async ({
        page
    }) => {
        await createNewIdentity(page);
        await goToImports(page);
        const ofxPath = createSampleOFX();
        const content = fs.readFileSync(ofxPath, "utf8");
        const target = page.getByTestId("imports-import-drop-target");

        for (const extension of ["ofx", "qfx"]) {
            const file = {
                content,
                name: `p15-preview.${extension}`,
                type: extension === "ofx" ? "application/x-ofx" : "application/octet-stream"
            };
            await dispatchImportDrag(target, "drop", [file]);
            await expect(page).toHaveURL(/\/imports\/new$/);
            await expect(page.getByText(file.name, { exact: true })).toBeVisible();
            await expect(page.getByText(/OFX • \d+ rows/i)).toBeVisible();
            await page.getByRole("button", { name: "Cancel" }).click();
            await expect(page).toHaveURL(/\/imports$/);
            await expect(page.getByRole("row", { name: new RegExp(file.name) })).toHaveCount(0);
        }

        fs.unlinkSync(ofxPath);
    });

    test("XML OFX picker and both surface drops reach preview without implicit import", async ({
        page
    }) => {
        await createNewIdentity(page);
        await goToImportNew(page);

        const pickerFile = {
            name: "p15-xml-picker.ofx",
            mimeType: "application/x-ofx",
            buffer: Buffer.from(XML_OFX_CONTENT)
        };
        await page.locator('input[type="file"]').setInputFiles(pickerFile);
        await expect(page.getByText(pickerFile.name, { exact: true })).toBeVisible();
        await expect(page.getByText(/OFX • \d+ rows?/i)).toBeVisible();
        await page.getByRole("button", { name: "Cancel" }).click();
        await expect(page).toHaveURL(/\/imports$/);
        await expect(page.getByRole("row", { name: new RegExp(pickerFile.name) })).toHaveCount(0);

        const surfaceCases = [
            {
                name: "p15-xml-imports.ofx",
                sourcePath: /\/imports$/,
                targetTestId: "imports-import-drop-target"
            },
            {
                name: "p15-xml-transactions.ofx",
                sourcePath: /\/transactions$/,
                targetTestId: "transaction-import-drop-target"
            }
        ] as const;

        for (const surfaceCase of surfaceCases) {
            if (surfaceCase.targetTestId === "transaction-import-drop-target") {
                await page.getByRole("link", { name: "Transactions", exact: true }).click();
                await page.getByTestId("transaction-table-toolbar").waitFor();
            }
            const file = {
                content: XML_OFX_CONTENT,
                name: surfaceCase.name,
                type: "application/x-ofx"
            };
            await dispatchImportDrag(page.getByTestId(surfaceCase.targetTestId), "drop", [file]);
            await expect(page).toHaveURL(/\/imports\/new$/);
            await expect(page.getByText(file.name, { exact: true })).toBeVisible();
            await expect(page.getByText(/OFX • \d+ rows?/i)).toBeVisible();
            await page.getByRole("button", { name: "Cancel" }).click();
            await expect(page).toHaveURL(surfaceCase.sourcePath);
        }
    });

    test("renamed JSON is rejected by picker and both surface drops", async ({ page }) => {
        await createNewIdentity(page);
        const renamedJson = {
            content: '{"date":"2026-07-25","description":"P15 JSON","amount":4.25}',
            name: "p15-renamed-json.csv",
            type: "text/csv"
        };

        await goToImportNew(page);
        await page.locator('input[type="file"]').setInputFiles({
            name: renamedJson.name,
            mimeType: renamedJson.type,
            buffer: Buffer.from(renamedJson.content)
        });
        await expect(page.getByTestId("file-dropzone").getByRole("alert")).toBeVisible();
        await expect(page).toHaveURL(/\/imports\/new$/);
        await expect(page.getByText(/CSV • \d+ rows?/i)).toHaveCount(0);

        await goToImports(page);
        const importsPicker = page.getByRole("button", { name: "Import new file" });
        await importsPicker.focus();
        await dispatchImportDrag(page.getByTestId("imports-import-drop-target"), "drop", [
            renamedJson
        ]);
        await expect(
            page.getByTestId("imports-import-drop-target").getByRole("alert")
        ).toBeVisible();
        await expect(importsPicker).toBeFocused();
        await expect(page).toHaveURL(/\/imports$/);

        await page.getByRole("link", { name: "Transactions", exact: true }).click();
        await page.getByTestId("transaction-table-toolbar").waitFor();
        const transactionTarget = page.getByTestId("transaction-import-drop-target");
        await dispatchImportDrag(transactionTarget, "drop", [renamedJson]);
        await expect(transactionTarget.getByRole("alert")).toBeVisible();
        await expect(page).toHaveURL(/\/transactions$/);
    });

    test("drop guidance and alerts meet theme contrast and zoomed visible geometry", async ({
        page
    }) => {
        await createNewIdentity(page);
        await page.setViewportSize({ width: 390, height: 844 });
        const valid = {
            content: "Date,Description,Amount\n2026-07-25,P15 geometry,1.00",
            name: "p15-geometry.csv",
            type: "text/csv"
        };
        const invalid = {
            content: '{"date":"2026-07-25","amount":1.00}',
            name: "p15-geometry-json.csv",
            type: "text/csv"
        };
        const surfaceCases = [
            {
                dark: false,
                targetTestId: "imports-import-drop-target"
            },
            {
                dark: true,
                targetTestId: "transaction-import-drop-target"
            }
        ] as const;

        for (const surfaceCase of surfaceCases) {
            await page.evaluate(() => {
                document.documentElement.style.zoom = "1";
            });
            if (surfaceCase.targetTestId === "imports-import-drop-target") {
                await goToImports(page);
            } else {
                await goToTransactions(page);
            }
            await page.evaluate((dark) => {
                document.documentElement.classList.toggle("dark", dark);
                document.documentElement.style.zoom = "2";
            }, surfaceCase.dark);

            const target = page.getByTestId(surfaceCase.targetTestId);
            await dispatchImportDrag(target, "dragenter", [valid]);
            const guidance = page.getByTestId("import-drop-guidance");
            await expect(guidance).toBeVisible();
            await expectFloatingWithinVisibleTarget(page, target, guidance);

            await dispatchImportDrag(target, "drop", [invalid]);
            const alert = target.getByRole("alert");
            await expect(alert).toBeVisible();
            await expectFloatingWithinVisibleTarget(page, target, alert);
            expect(await measuredContrastRatio(alert)).toBeGreaterThanOrEqual(4.5);
            await expect(page).toHaveURL(
                surfaceCase.targetTestId === "imports-import-drop-target"
                    ? /\/imports$/
                    : /\/transactions$/
            );
        }

        await page.evaluate(() => {
            document.documentElement.classList.remove("dark");
            document.documentElement.style.zoom = "1";
        });
    });

    test("CSV and OFX lineage survives edits/reload and delete is isolated one-step history", async ({
        page
    }) => {
        await createNewIdentity(page);
        const csvFilename = "p14-lineage-a.csv";
        const ofxFilename = "p14-lineage-b.ofx";
        const liveCsvDescriptions = [
            "P14 CSV negative",
            "P14 CSV positive",
            "P14 CSV zero"
        ] as const;
        const independentlyDeletedDescription = "P14 CSV independently deleted";
        const ofxDescription = "P14 OFX survivor";
        const manualDescription = "P14 manual survivor";
        let csvTransactionIds: string[] = [];
        let independentlyDeletedTransactionId = "";
        let ofxTransactionId = "";
        let manualTransactionId = "";
        const transactionId = async (description: string): Promise<string> => {
            const id = await page
                .getByRole("row", { name: new RegExp(description) })
                .getAttribute("data-transaction-id");
            if (!id) throw new Error(`Missing transaction identity for ${description}`);
            return id;
        };

        await test.step("import the target CSV with negative and zero minor-unit values", async () => {
            await goToImportNew(page);
            await page.locator('input[type="file"]').setInputFiles({
                name: csvFilename,
                mimeType: "text/csv",
                buffer: Buffer.from(
                    [
                        "Date,Description,Amount",
                        "2026-06-01,P14 CSV negative,-12.50",
                        "2026-06-02,P14 CSV positive,4.25",
                        "2026-06-03,P14 CSV zero,0.00",
                        `2026-06-04,${independentlyDeletedDescription},8.50`
                    ].join("\n")
                )
            });
            await page.getByRole("tab", { name: /Columns/i }).click();
            await page.getByRole("button", { name: /Auto-detect/i }).click();
            await expect(page.getByText(/All required fields mapped/i)).toBeVisible();
            await page.getByRole("tab", { name: /Account/i }).click();
            await page.locator("#account-select").click();
            await page.getByRole("option", { name: /Default/i }).click();
            await page.getByRole("button", { name: /Import 4 Transactions/i }).click();
            await expect(page).toHaveURL(/\/transactions/);
        });

        await test.step("capture the first amount once and expose it accessibly after reload", async () => {
            const row = page.getByRole("row", { name: /P14 CSV negative/i });
            const firstEdit = await activateTransactionEditor(row, "amount");
            await firstEdit.fill("-20.75");
            await firstEdit.press("Enter");
            await expectTransactionCellDisplay(row, "amount", "-20.75");

            const secondEdit = await activateTransactionEditor(row, "amount");
            await secondEdit.fill("-30.25");
            await secondEdit.press("Enter");
            await expectTransactionCellDisplay(row, "amount", "-30.25");

            const provenanceEditor = await activateTransactionEditor(row, "amount");
            await expect(provenanceEditor).toHaveValue("-30.25");
            await expect(provenanceEditor).toHaveAttribute(
                "aria-description",
                /Original imported amount: -USD\s12\.50/
            );
            await provenanceEditor.hover();
            await expect(
                page
                    .getByTestId("original-amount-tooltip")
                    .filter({ hasText: /Original imported amount: -USD\s12\.50/ })
            ).toBeVisible();

            const zeroRow = page.getByRole("row", { name: /P14 CSV zero/i });
            const uneditedZero = await activateTransactionEditor(zeroRow, "amount");
            await expect(uneditedZero).not.toHaveAttribute("aria-description");
            await uneditedZero.press("Escape");
            await expectTransactionCellDisplay(zeroRow, "amount", "0.00");

            await reloadPage(page);
            const reloadedRow = page.getByRole("row", { name: /P14 CSV negative/i });
            // Enter through the keyboard so provenance is tested on a genuine focus event.
            // Double-click already focuses the editor and suppresses Radix's focus tooltip;
            // calling focus() again on that same input does not emit another focus event.
            const reloadedAmountCell = transactionGridCell(reloadedRow, "amount");
            await reloadedAmountCell.click();
            await reloadedAmountCell.press("Enter");
            const reloadedEditor = reloadedRow.getByTestId("amount-editable");
            await expect(reloadedEditor).toBeFocused();
            await expect(reloadedEditor).toHaveValue("-30.25");
            await expect(
                page
                    .getByTestId("original-amount-tooltip")
                    .filter({ hasText: /Original imported amount: -USD\s12\.50/ })
            ).toBeVisible();
            await reloadedEditor.press("Escape");
            await expectTransactionCellDisplay(reloadedRow, "amount", "-30.25");
        });

        await test.step("ordinary deletion leaves exactly three live linked identities", async () => {
            csvTransactionIds = await Promise.all(
                liveCsvDescriptions.map((description) => transactionId(description))
            );
            independentlyDeletedTransactionId = await transactionId(
                independentlyDeletedDescription
            );

            const independentlyDeletedRow = page.getByRole("row", {
                name: new RegExp(independentlyDeletedDescription)
            });
            await independentlyDeletedRow.getByTestId("delete-button").click();
            await independentlyDeletedRow.getByTestId("delete-button").click();
            await expect(
                page.locator(`[data-transaction-id="${independentlyDeletedTransactionId}"]`)
            ).toHaveCount(0);
            for (const id of csvTransactionIds)
                await expect(page.locator(`[data-transaction-id="${id}"]`)).toBeVisible();
        });

        await test.step("add a manual row and import a distinct OFX batch", async () => {
            manualTransactionId = await addEmptyTransaction(page);
            const manualRow = page.locator(`[data-transaction-id="${manualTransactionId}"]`);
            const manualDescriptionEditor = manualRow.getByTestId("description-editable");
            await expect(manualDescriptionEditor).toBeFocused();
            await manualDescriptionEditor.fill(manualDescription);
            await manualDescriptionEditor.press("Enter");
            await expectTransactionCellDisplay(manualRow, "description", manualDescription);
            const manualAmountEditor = await activateTransactionEditor(manualRow, "amount");
            await manualAmountEditor.fill("7.77");
            await manualAmountEditor.press("Enter");
            await expectTransactionCellDisplay(manualRow, "amount", "7.77");

            await goToImportNew(page);
            await page.locator('input[type="file"]').setInputFiles({
                name: ofxFilename,
                mimeType: "application/x-ofx",
                buffer: Buffer.from(`OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<DTSERVER>20260604120000
<LANGUAGE>ENG
</SONRS>
</SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>P14-B
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<STMTRS>
<CURDEF>USD
<BANKACCTFROM>
<BANKID>123456789
<ACCTID>P14B
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260603
<DTEND>20260604
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260603
<TRNAMT>3.21
<FITID>P14-OFX-B-1
<NAME>${ofxDescription}
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>3.21
<DTASOF>20260604
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`)
            });
            await expect(page.getByText(/OFX • \d+ rows/i)).toBeVisible();
            await page.getByRole("tab", { name: /Account/i }).click();
            await page.locator("#account-select").click();
            await page.getByRole("option", { name: /Default/i }).click();
            await page.getByRole("button", { name: /Import 1 Transaction/i }).click();
            await expect(page).toHaveURL(/\/transactions/);
            await expect(page.getByRole("row", { name: new RegExp(ofxDescription) })).toBeVisible();
            ofxTransactionId = await transactionId(ofxDescription);
        });

        await test.step("delete only the chosen import and describe the boundary precisely", async () => {
            await goToImports(page);
            const targetImport = page.getByRole("row", { name: new RegExp(csvFilename) });
            await expect(targetImport.getByRole("cell").nth(1)).toHaveText("3");
            await targetImport
                .getByRole("button", { name: new RegExp(`Delete import ${csvFilename}`) })
                .click();
            const dialog = page.getByRole("alertdialog");
            await expect(dialog).toContainText("3 transactions");
            await expect(dialog).toContainText("Transactions from other imports");
            await expect(dialog).toContainText("added manually will not be deleted");
            await expect(dialog).toContainText("undo this as one action");
            await page.getByTestId("confirm-delete-import").click();
            await expect(page.getByRole("row", { name: new RegExp(csvFilename) })).toHaveCount(0);
            await expect(page.getByRole("row", { name: new RegExp(ofxFilename) })).toBeVisible();

            await page.getByRole("link", { name: "Transactions", exact: true }).click();
            await page.getByTestId("transaction-table-toolbar").waitFor();
            for (const id of csvTransactionIds)
                await expect(page.locator(`[data-transaction-id="${id}"]`)).toHaveCount(0);
            await expect(
                page.locator(`[data-transaction-id="${independentlyDeletedTransactionId}"]`)
            ).toHaveCount(0);
            await expect(page.locator(`[data-transaction-id="${ofxTransactionId}"]`)).toBeVisible();
            await expect(
                page.locator(`[data-transaction-id="${manualTransactionId}"]`)
            ).toBeVisible();
        });

        await test.step("one Undo restores the exact import and one Redo removes it again", async () => {
            await page.getByRole("button", { name: "Undo" }).click();
            for (const id of csvTransactionIds)
                await expect(page.locator(`[data-transaction-id="${id}"]`)).toBeVisible();
            await expect(
                page.locator(`[data-transaction-id="${independentlyDeletedTransactionId}"]`)
            ).toHaveCount(0);
            await expect(page.locator(`[data-transaction-id="${ofxTransactionId}"]`)).toBeVisible();
            await expect(
                page.locator(`[data-transaction-id="${manualTransactionId}"]`)
            ).toBeVisible();

            await page.getByRole("link", { name: "Imports", exact: true }).click();
            await page.getByRole("heading", { name: "Imports", level: 1 }).waitFor();
            await expect(page.getByRole("row", { name: new RegExp(csvFilename) })).toBeVisible();
            await page.getByRole("link", { name: "Transactions", exact: true }).click();
            await page.getByTestId("transaction-table-toolbar").waitFor();
            await page.getByRole("button", { name: "Redo" }).click();
            for (const id of csvTransactionIds)
                await expect(page.locator(`[data-transaction-id="${id}"]`)).toHaveCount(0);
            await expect(
                page.locator(`[data-transaction-id="${independentlyDeletedTransactionId}"]`)
            ).toHaveCount(0);
            await expect(page.locator(`[data-transaction-id="${ofxTransactionId}"]`)).toBeVisible();
            await expect(
                page.locator(`[data-transaction-id="${manualTransactionId}"]`)
            ).toBeVisible();
        });
    });

    test("nested duplicate import count matches its reversible exact deletion", async ({
        page
    }) => {
        await createNewIdentity(page);
        const parentFilename = "p14-nested-parent.csv";
        const nestedFilename = "p14-nested-child.csv";
        const unrelatedFilename = "p14-nested-unrelated.csv";
        const duplicateDescription = "P14 nested duplicate identity";
        const unrelatedDescription = "P14 nested unrelated survivor";
        const importSingleCsv = async (
            filename: string,
            date: string,
            description: string,
            amount: string
        ) => {
            await goToImportNew(page);
            await page.locator('input[type="file"]').setInputFiles({
                name: filename,
                mimeType: "text/csv",
                buffer: Buffer.from(
                    ["Date,Description,Amount", `${date},${description},${amount}`].join("\n")
                )
            });
            await page.getByRole("tab", { name: /Columns/i }).click();
            await page.getByRole("button", { name: /Auto-detect/i }).click();
            await expect(page.getByText(/All required fields mapped/i)).toBeVisible();
            await page.getByRole("tab", { name: /Account/i }).click();
            await page.locator("#account-select").click();
            await page.getByRole("option", { name: /Default/i }).click();
            await page.getByRole("button", { name: /Import 1 Transaction/i }).click();
            await expect(page).toHaveURL(/\/transactions/);
        };

        await test.step("ordinary identical imports create one parent and one nested identity", async () => {
            await importSingleCsv(parentFilename, "2026-06-10", duplicateDescription, "12.34");
            await importSingleCsv(nestedFilename, "2026-06-10", duplicateDescription, "12.34");
        });

        const parentRow = page.getByRole("row", { name: new RegExp(duplicateDescription) });
        const parentTransactionId = await parentRow.getAttribute("data-transaction-id");
        if (!parentTransactionId) throw new Error("Missing nested duplicate parent identity");
        await expect(parentRow.getByTitle("Potential duplicate")).toBeVisible();

        let manualTransactionId = "";
        let unrelatedTransactionId = "";
        await test.step("add unrelated manual and imported survivors", async () => {
            manualTransactionId = await addEmptyTransaction(page);
            const manualRow = page.locator(`[data-transaction-id="${manualTransactionId}"]`);
            const descriptionEditor = manualRow.getByTestId("description-editable");
            await expect(descriptionEditor).toBeFocused();
            await descriptionEditor.fill("P14 nested manual survivor");
            await descriptionEditor.press("Enter");
            await expectTransactionCellDisplay(
                manualRow,
                "description",
                "P14 nested manual survivor"
            );

            await importSingleCsv(unrelatedFilename, "2026-06-11", unrelatedDescription, "45.67");
            unrelatedTransactionId =
                (await page
                    .getByRole("row", { name: new RegExp(unrelatedDescription) })
                    .getAttribute("data-transaction-id")) ?? "";
            if (!unrelatedTransactionId) {
                throw new Error("Missing nested journey unrelated import identity");
            }
        });

        await test.step("parent and nested imports each report one current logical identity", async () => {
            await goToImports(page);
            const parentImport = page.getByRole("row", { name: new RegExp(parentFilename) });
            const nestedImport = page.getByRole("row", { name: new RegExp(nestedFilename) });
            const unrelatedImport = page.getByRole("row", {
                name: new RegExp(unrelatedFilename)
            });

            await expect(parentImport.getByRole("cell").nth(1)).toHaveText("1");
            await expect(nestedImport.getByRole("cell").nth(1)).toHaveText("1");
            await expect(unrelatedImport.getByRole("cell").nth(1)).toHaveText("1");
            await nestedImport
                .getByRole("button", { name: new RegExp(`Delete import ${nestedFilename}`) })
                .click();
            await expect(page.getByRole("alertdialog")).toContainText("1 transaction");
            await page.getByTestId("confirm-delete-import").click();
            await expect(nestedImport).toHaveCount(0);
            await expect(parentImport).toBeVisible();
            await expect(unrelatedImport).toBeVisible();
        });

        await test.step("delete, Undo and Redo affect only the exact nested identity and record", async () => {
            await page.getByRole("link", { name: "Transactions", exact: true }).click();
            await page.getByTestId("transaction-table-toolbar").waitFor();
            const preservedParent = page.locator(`[data-transaction-id="${parentTransactionId}"]`);
            await expect(preservedParent).toBeVisible();
            await expect(preservedParent.getByTitle("Potential duplicate")).toHaveCount(0);
            await expect(
                page.locator(`[data-transaction-id="${unrelatedTransactionId}"]`)
            ).toBeVisible();
            await expect(
                page.locator(`[data-transaction-id="${manualTransactionId}"]`)
            ).toBeVisible();

            await page.getByRole("button", { name: "Undo" }).click();
            await expect(preservedParent.getByTitle("Potential duplicate")).toBeVisible();
            await expect(
                page.locator(`[data-transaction-id="${unrelatedTransactionId}"]`)
            ).toBeVisible();
            await expect(
                page.locator(`[data-transaction-id="${manualTransactionId}"]`)
            ).toBeVisible();
            await page.getByRole("link", { name: "Imports", exact: true }).click();
            await page.getByRole("heading", { name: "Imports", level: 1 }).waitFor();
            await expect(page.getByRole("row", { name: new RegExp(nestedFilename) })).toBeVisible();

            await page.getByRole("link", { name: "Transactions", exact: true }).click();
            await page.getByTestId("transaction-table-toolbar").waitFor();
            await page.getByRole("button", { name: "Redo" }).click();
            await expect(preservedParent).toBeVisible();
            await expect(preservedParent.getByTitle("Potential duplicate")).toHaveCount(0);
            await expect(
                page.locator(`[data-transaction-id="${unrelatedTransactionId}"]`)
            ).toBeVisible();
            await expect(
                page.locator(`[data-transaction-id="${manualTransactionId}"]`)
            ).toBeVisible();
            await page.getByRole("link", { name: "Imports", exact: true }).click();
            await page.getByRole("heading", { name: "Imports", level: 1 }).waitFor();
            await expect(page.getByRole("row", { name: new RegExp(nestedFilename) })).toHaveCount(
                0
            );
            await expect(page.getByRole("row", { name: new RegExp(parentFilename) })).toBeVisible();
            await expect(
                page.getByRole("row", { name: new RegExp(unrelatedFilename) })
            ).toBeVisible();
        });
    });

    test("original amount tooltip stays inside the zoomed virtualized viewport", async ({
        page
    }) => {
        await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
        await createNewIdentity(page);

        const descriptions = Array.from(
            { length: 14 },
            (_, index) => `P14 tooltip row ${String(index).padStart(2, "0")}`
        );
        await goToImportNew(page);
        await page.locator('input[type="file"]').setInputFiles({
            name: "p14-tooltip-geometry.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(
                [
                    "Date,Description,Amount",
                    ...descriptions.map(
                        (description, index) =>
                            `2026-07-24,${description},${(index + 1).toFixed(2)}`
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
        await page.getByRole("button", { name: /Import 14 Transactions/i }).click();
        await expect(page).toHaveURL(/\/transactions/);

        for (const [index, description] of [
            [0, descriptions[0]],
            [5, descriptions[5]],
            [10, descriptions[10]]
        ] as const) {
            const row = page.getByRole("row", { name: new RegExp(description) });
            const amount = await activateTransactionEditor(row, "amount");
            await amount.fill(String(index + 2));
            await amount.press("Enter");
            await expectTransactionCellDisplay(row, "amount", `${index + 2}.00`);
            const provenanceEditor = await activateTransactionEditor(row, "amount");
            await expect(provenanceEditor).toHaveAttribute(
                "aria-description",
                new RegExp(`Original imported amount: USD\\s${index + 1}\\.00`)
            );
            await provenanceEditor.press("Escape");
            await expectTransactionCellDisplay(row, "amount", `${index + 2}.00`);
        }

        const virtualIndexFor = async (description: string): Promise<number> => {
            const row = await stableTransactionRow(
                page.getByRole("row", { name: new RegExp(description) })
            );
            const index = await row
                .locator("xpath=ancestor::*[@data-index][1]")
                .getAttribute("data-index");
            const parsed = Number(index);
            if (index == null || !Number.isInteger(parsed)) {
                throw new Error(`${description} has no virtual row index`);
            }
            return parsed;
        };
        const lowerRowIndex = await virtualIndexFor(descriptions[10]);
        const rightOffsetRowIndex = await virtualIndexFor(descriptions[5]);

        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => {
            document.documentElement.style.zoom = "2";
        });

        const transactionScroller = page.getByTestId("transaction-table").locator("..");
        const revealVirtualRow = async (index: number, description: string): Promise<void> => {
            await transactionScroller.evaluate((element, rowIndex) => {
                element.scrollTop = rowIndex * 57;
                element.dispatchEvent(new Event("scroll"));
            }, index);
            await expect(page.getByRole("row", { name: new RegExp(description) })).toBeVisible();
        };
        const tooltipGeometry = async (expectedText: RegExp) => {
            const tooltip = page
                .getByTestId("original-amount-tooltip")
                .filter({ hasText: expectedText });
            await expect(tooltip).toBeVisible();
            await expect(tooltip).toContainText(expectedText);
            return tooltip.evaluate((element) => {
                const box = element.getBoundingClientRect();
                const arrowBox = element.querySelector("svg")?.getBoundingClientRect();
                const textBoxes = Array.from(element.childNodes).flatMap((node) => {
                    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return [];
                    const range = document.createRange();
                    range.selectNodeContents(node);
                    return Array.from(range.getClientRects()).map((rect) => ({
                        bottom: rect.bottom,
                        left: rect.left,
                        right: rect.right,
                        top: rect.top
                    }));
                });
                return {
                    arrow:
                        arrowBox == null
                            ? undefined
                            : {
                                  bottom: arrowBox.bottom,
                                  left: arrowBox.left,
                                  right: arrowBox.right,
                                  top: arrowBox.top
                              },
                    box: {
                        bottom: box.bottom,
                        left: box.left,
                        right: box.right,
                        top: box.top
                    },
                    textBoxes
                };
            });
        };
        const expectContained = async (
            description: string,
            expectedText: RegExp,
            interaction: "focus" | "hover"
        ) => {
            await page.evaluate(() => {
                if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            });
            await page.mouse.move(0, 0);
            // Hover and focus on the same row show identical text. Wait for the
            // previous tooltip to close so its exit cannot satisfy the next check.
            await expect(page.getByTestId("original-amount-tooltip")).toHaveCount(0);

            const row = page.getByRole("row", { name: new RegExp(description) });
            const amount = await activateTransactionEditor(row, "amount");
            if (interaction === "focus") {
                await amount.focus();
            } else {
                // Let Playwright wait for the zoomed virtual row to settle. A forced
                // hover can land while the editor is still moving beneath the pointer.
                await amount.hover();
            }

            const viewport = await page.evaluate(() => ({
                bottom: window.innerHeight,
                left: 0,
                right: window.innerWidth,
                top: 0
            }));
            const geometryIsContained = async () => {
                const geometry = await tooltipGeometry(expectedText);
                const boxes = [
                    geometry.box,
                    ...geometry.textBoxes,
                    ...(geometry.arrow == null ? [] : [geometry.arrow])
                ];
                return boxes.every(
                    (box) =>
                        box.left >= viewport.left &&
                        box.top >= viewport.top &&
                        box.right <= viewport.right &&
                        box.bottom <= viewport.bottom
                );
            };
            await expect
                .poll(geometryIsContained, {
                    message: `${description} ${interaction} tooltip geometry`
                })
                .toBe(true);
            const geometry = await tooltipGeometry(expectedText);
            expect(
                await geometryIsContained(),
                `${description} ${interaction}: ${JSON.stringify({ geometry, viewport })}`
            ).toBe(true);
            await expect(amount).toHaveAttribute("aria-description", expectedText);
        };

        await test.step("first-row focus and hover are the favorable control", async () => {
            await transactionScroller.evaluate((element) => {
                element.scrollLeft = element.scrollWidth;
                element.scrollTop = 0;
            });
            await expectContained(descriptions[0], /Original imported amount: USD\s1\.00/, "hover");
            await expectContained(descriptions[0], /Original imported amount: USD\s1\.00/, "focus");
        });

        await test.step("lower visible row focus and hover remain contained", async () => {
            await revealVirtualRow(lowerRowIndex, descriptions[10]);
            await expectContained(
                descriptions[10],
                /Original imported amount: USD\s11\.00/,
                "hover"
            );
            await expectContained(
                descriptions[10],
                /Original imported amount: USD\s11\.00/,
                "focus"
            );
        });

        await test.step("right-offset virtual row focus and hover remain contained", async () => {
            await transactionScroller.evaluate((element) => {
                element.scrollLeft = Math.round((element.scrollWidth - element.clientWidth) * 0.75);
            });
            await revealVirtualRow(rightOffsetRowIndex, descriptions[5]);
            await expectContained(descriptions[5], /Original imported amount: USD\s6\.00/, "hover");
            await expectContained(descriptions[5], /Original imported amount: USD\s6\.00/, "focus");
        });
    });

    test("CSV import journey: upload, configure tabs, and see preview", async ({ page }) => {
        await createNewIdentity(page);

        let csvPath: string;

        await test.step("navigate to import page with file dropzone", async () => {
            await goToImportNew(page);

            await expect(page.getByRole("heading", { name: /Import Transactions/i })).toBeVisible();
            await expect(page.locator('[data-testid="file-dropzone"]')).toBeVisible();
        });

        await test.step("upload CSV file and see split preview", async () => {
            csvPath = createSampleBankCSV();

            const picker = page.getByRole("button", {
                name: "Choose a CSV, OFX, or QFX file"
            });
            await picker.focus();
            await expect(picker).toBeFocused();
            const fileChooser = page.waitForEvent("filechooser");
            await picker.press("Enter");
            await (await fileChooser).setFiles(csvPath);

            // Should show file name and stats (6 rows including header)
            await expect(page.getByText(/\.csv/i)).toBeVisible({ timeout: 15_000 });
            await expect(page.getByText(/6 rows/i)).toBeVisible();
        });

        await test.step("preserve named keyboard tabs and labelled panels on mobile", async () => {
            await page.setViewportSize({ width: 320, height: 720 });

            const tabNames = ["Template", "Columns", "Format", "Duplicates", "Account"] as const;
            const templateTab = page.getByRole("tab", { name: "Template", exact: true });

            await expect(templateTab).toHaveCount(1);
            await templateTab.focus();
            const tabList = page.getByRole("tablist").filter({ has: templateTab });
            const fits = await tabList.evaluate((list) => {
                const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
                return (
                    list.scrollWidth <= list.clientWidth &&
                    new Set(tabs.map((tab) => tab.getBoundingClientRect().top)).size === 1
                );
            });
            expect(fits).toBe(true);

            for (const tabName of tabNames) {
                const tab = page.getByRole("tab", { name: tabName, exact: true });
                const panel = page.getByRole("tabpanel", { name: tabName, exact: true });

                await expect(tab).toHaveCount(1);
                await expect(tab).toBeFocused();
                await expect(tab).toHaveAttribute("aria-selected", "true");
                await expect(panel).toBeVisible();

                const tabId = await tab.getAttribute("id");
                const panelId = await panel.getAttribute("id");

                expect(tabId).toBeTruthy();
                expect(panelId).toBeTruthy();
                await expect(tab).toHaveAttribute("aria-controls", panelId ?? "missing-panel-id");
                await expect(panel).toHaveAttribute("aria-labelledby", tabId ?? "missing-tab-id");

                await tab.press("ArrowRight");
            }

            await expect(templateTab).toBeFocused();
            await expect(templateTab).toHaveAttribute("aria-selected", "true");

            await page.setViewportSize({ width: 1280, height: 720 });
        });

        await test.step("verify tabbed configuration panel", async () => {
            // Should show config tabs
            await expect(page.getByRole("tab", { name: /Template/i })).toBeVisible();
            await expect(page.getByRole("tab", { name: /Columns/i })).toBeVisible();
            await expect(page.getByRole("tab", { name: /Format/i })).toBeVisible();
            await expect(page.getByRole("tab", { name: /Duplicates/i })).toBeVisible();
            await expect(page.getByRole("tab", { name: /Account/i })).toBeVisible();
        });

        await test.step("access column mapping tab", async () => {
            await page.getByRole("tab", { name: /Columns/i }).click();

            // Should show column mapping controls
            await expect(page.getByText(/date|amount|description/i).first()).toBeVisible();
        });

        await test.step("access account tab and see selection required", async () => {
            await page.getByRole("tab", { name: /Account/i }).click();

            // Should show account selector
            await expect(page.getByText(/target account/i)).toBeVisible();
        });

        await test.step("verify summary statistics", async () => {
            // Should show summary stats
            await expect(page.getByText(/total rows/i)).toBeVisible();
            // "Valid" label in summary card
            await expect(page.getByText("Valid", { exact: true })).toBeVisible();
        });

        await test.step("cleanup", async () => {
            fs.unlinkSync(csvPath);
        });
    });

    test("OFX import journey: upload and see auto-parsed data", async ({ page }) => {
        await createNewIdentity(page);

        let ofxPath: string;

        await test.step("navigate to import page", async () => {
            await goToImportNew(page);
            await expect(page.locator('[data-testid="file-dropzone"]')).toBeVisible();
        });

        await test.step("upload OFX file", async () => {
            ofxPath = createSampleOFX();

            const fileInput = page.locator('input[type="file"]');
            await fileInput.setInputFiles(ofxPath);

            // Should show file type as "OFX" in the header stats
            await expect(page.getByText(/OFX • \d+ rows/i)).toBeVisible({ timeout: 15_000 });
        });

        await test.step("verify OFX-specific tab visibility", async () => {
            // OFX should NOT show Columns or Format tabs (they're CSV-only)
            await expect(page.getByRole("tab", { name: /Template/i })).toBeVisible();
            await expect(page.getByRole("tab", { name: /Duplicates/i })).toBeVisible();
            await expect(page.getByRole("tab", { name: /Account/i })).toBeVisible();
        });

        await test.step("verify transactions are parsed", async () => {
            // Should show import button with transaction count
            await expect(
                page.getByRole("button", { name: /Import \d+ Transactions/i })
            ).toBeVisible();
        });

        await test.step("cleanup", async () => {
            fs.unlinkSync(ofxPath);
        });
    });

    test("import page shows supported formats", async ({ page }) => {
        await createNewIdentity(page);
        await goToImportNew(page);

        // Should mention supported formats
        await expect(page.getByText(/csv|ofx/i).first()).toBeVisible();
    });

    test("duplicate detection settings are configurable", async ({ page }) => {
        await createNewIdentity(page);

        let csvPath: string;

        await test.step("upload CSV file", async () => {
            await goToImportNew(page);
            csvPath = createSampleBankCSV();

            const fileInput = page.locator('input[type="file"]');
            await fileInput.setInputFiles(csvPath);

            // 6 rows including header
            await expect(page.getByText(/6 rows/i)).toBeVisible({ timeout: 15_000 });
        });

        await test.step("access duplicates tab", async () => {
            await page.getByRole("tab", { name: /Duplicates/i }).click();

            // Should show duplicate detection section
            await expect(page.getByText(/duplicate detection/i)).toBeVisible();
        });

        await test.step("configure date matching", async () => {
            // Should show date matching options
            await expect(page.getByText(/date matching/i)).toBeVisible();
            await expect(page.getByLabel(/exact date match/i)).toBeVisible();
        });

        await test.step("configure description matching", async () => {
            // Should show description matching options
            await expect(page.getByText(/description matching/i)).toBeVisible();
        });

        await test.step("configure old transaction filter", async () => {
            // Should show old transaction filter section with new label
            await expect(page.getByText(/how to handle old transactions/i)).toBeVisible();
            // Should show filter mode options (one of the radio options) - use first() to handle duplicates
            await expect(page.getByText(/import all old transactions/i).first()).toBeVisible();
        });

        await test.step("cleanup", async () => {
            fs.unlinkSync(csvPath);
        });
    });

    test("CSV import creates transactions and auto-saves template on first import", async ({
        page
    }) => {
        await createNewIdentity(page);

        let csvPath: string;

        await test.step("upload CSV file", async () => {
            await goToImportNew(page);
            csvPath = createSampleBankCSV();

            const fileInput = page.locator('input[type="file"]');
            await fileInput.setInputFiles(csvPath);

            await expect(page.getByText(/6 rows/i)).toBeVisible({ timeout: 15_000 });
        });

        await test.step("configure column mappings", async () => {
            await page.getByRole("tab", { name: /Columns/i }).click();
            // Wait for tab panel to be visible
            const autoDetectBtn = page.getByRole("button", { name: /Auto-detect/i });
            await expect(autoDetectBtn).toBeVisible();
            // Click "Auto-detect" button to map columns
            await autoDetectBtn.click();
            // Wait for mappings to apply - check for the green "All required fields mapped" message
            await expect(page.getByText(/All required fields mapped/i)).toBeVisible({
                timeout: 15_000
            });
        });

        await test.step("select target account", async () => {
            await page.getByRole("tab", { name: /Account/i }).click();

            // Select the default account created during identity setup
            const accountSelect = page.locator("#account-select");
            await accountSelect.click();
            // Select the "Default" account by name
            await page.getByRole("option", { name: /Default/i }).click();
        });

        await test.step("verify import button is enabled and click", async () => {
            // Should show import button with transaction count (5 data rows)
            const importButton = page.getByRole("button", { name: /Import \d+ Transactions/i });
            await expect(importButton).toBeEnabled({ timeout: 15_000 });
            await importButton.click();
        });

        await test.step("verify redirected to transactions page with new transactions", async () => {
            // Should redirect to transactions page
            await expect(page).toHaveURL(/\/transactions/);

            // Should show all 5 imported transactions - check for rows containing description text
            await expect(page.getByRole("row", { name: /Coffee Shop/i })).toBeVisible({
                timeout: 15_000
            });
            await expect(page.getByRole("row", { name: /Direct Deposit/i })).toBeVisible();
            await expect(page.getByText("5 transactions")).toBeVisible();
        });

        await test.step("verify template was auto-saved on first import", async () => {
            // Navigate back to import page
            await goToImportNew(page);
            csvPath = createSampleBankCSV();

            const fileInput = page.locator('input[type="file"]');
            await fileInput.setInputFiles(csvPath);

            await expect(page.getByText(/6 rows/i)).toBeVisible({ timeout: 15_000 });

            // Go to Template tab - should now have auto-saved template
            await page.getByRole("tab", { name: /Template/i }).click();

            // The auto-saved template should be visible in the template selector dropdown
            const templateCombobox = page.getByRole("combobox", { name: /Import Template/i });
            await expect(templateCombobox).toContainText(/test-import-\d+/i);
        });

        await test.step("cleanup", async () => {
            fs.unlinkSync(csvPath);
        });
    });

    test("selecting template and importing auto-updates template config", async ({ page }) => {
        await createNewIdentity(page);

        let csvPath: string;
        let csvPath2: string;

        await test.step("first import to create template", async () => {
            await goToImportNew(page);
            csvPath = createSampleBankCSV();

            const fileInput = page.locator('input[type="file"]');
            await fileInput.setInputFiles(csvPath);
            await expect(page.getByText(/6 rows/i)).toBeVisible({ timeout: 15_000 });

            // Configure column mappings
            await page.getByRole("tab", { name: /Columns/i }).click();
            await page.getByRole("button", { name: /Auto-detect/i }).click();

            // Select account
            await page.getByRole("tab", { name: /Account/i }).click();
            await expect(page.getByText(/Target Account/i)).toBeVisible();
            const accountSelect = page.locator("#account-select");
            await accountSelect.click();
            await expect(page.getByRole("option", { name: /Default/i })).toBeVisible();
            await page.getByRole("option", { name: /Default/i }).click();

            // Import
            const importBtn = page.getByRole("button", { name: /Import \d+ Transactions/i });
            await expect(importBtn).toBeEnabled({ timeout: 15_000 });
            await importBtn.click();
            await expect(page).toHaveURL(/\/transactions/);
        });

        await test.step("second import with template selected and modified config", async () => {
            await goToImportNew(page);
            // Create a CSV with different transaction data to avoid duplicate detection
            csvPath2 = createTestFile(
                `Date,Description,Amount,Balance
2024-02-01,Office Supplies,-125.00,5000.00
2024-02-02,Client Payment,3500.00,8500.00
2024-02-03,Utility Bill,-89.99,8410.01`,
                "csv"
            );

            const fileInput = page.locator('input[type="file"]');
            await fileInput.setInputFiles(csvPath2);
            await expect(page.getByText(/4 rows/i)).toBeVisible({ timeout: 15_000 });

            // Select the auto-saved template from the Template tab
            await page.getByRole("tab", { name: /Template/i }).click();
            // Use the template selector (select dropdown)
            const templateTrigger = page.locator("#template-select");
            await templateTrigger.click();
            // Select the first non-"No template" option (the auto-saved template)
            await page.getByRole("option", { name: /test-import-\d+/i }).click();

            // Change a config setting (e.g., date matching mode)
            await page.getByRole("tab", { name: /Duplicates/i }).click();
            const exactDateRadio = page.getByLabel(/exact date match/i);
            const withinDateRadio = page.getByLabel(/Allow dates within range/i);
            const wasExact = await exactDateRadio.isChecked();
            // Click the opposite option to toggle (radio buttons don't toggle when clicking the selected option)
            if (wasExact) {
                await withinDateRadio.click();
            } else {
                await exactDateRadio.click();
            }

            // Select account
            await page.getByRole("tab", { name: /Account/i }).click();
            const accountSelect2 = page.locator("#account-select");
            await accountSelect2.click();
            await page.getByRole("option", { name: /Default/i }).click();

            // Import (should auto-update template)
            const importBtn = page.getByRole("button", { name: /Import \d+ Transactions/i });
            await expect(importBtn).toBeEnabled({ timeout: 15_000 });
            await importBtn.click();
            await expect(page).toHaveURL(/\/transactions/);

            // Verify the config change was saved by checking on third import
            await goToImportNew(page);
            const csvPath3 = createTestFile(
                `Date,Description,Amount,Balance
2024-03-01,Test Transaction,-50.00,1000.00`,
                "csv"
            );
            const fileInput2 = page.locator('input[type="file"]');
            await fileInput2.setInputFiles(csvPath3);
            await expect(page.getByText(/2 rows/i)).toBeVisible({ timeout: 15_000 });

            // Select template and check if config persisted
            await page.getByRole("tab", { name: /Template/i }).click();
            const templateTrigger2 = page.locator("#template-select");
            await templateTrigger2.click();
            await page.getByRole("option", { name: /test-import-\d+/i }).click();

            await page.getByRole("tab", { name: /Duplicates/i }).click();
            const exactDateRadio2 = page.getByLabel(/exact date match/i);
            // Should now have the toggled value (opposite of original)
            await expect(exactDateRadio2).toHaveAttribute(
                "aria-checked",
                wasExact ? "false" : "true"
            );

            // Cleanup temp files
            fs.unlinkSync(csvPath3);
        });

        await test.step("cleanup", async () => {
            fs.unlinkSync(csvPath);
            fs.unlinkSync(csvPath2);
        });
    });

    /**
     * UR-008 — a headerless CSV must import without the user configuring
     * anything, and the summary must name its exclusion reasons distinctly.
     *
     * The fixture is SYNTHETIC but reproduces the reported file's STRUCTURE:
     * no header row, `dd/MM/yyyy` dates, quoted fields, an amount with an
     * explicit leading plus, and a quoted description containing a comma.
     *
     * The date column is sized deliberately. Every value but the last has a
     * leading field of 12 or less, so it reads equally well as MM/dd/yyyy; only
     * the final `30/06/2026` settles the column. A detector that samples the
     * opening rows resolves it wrongly, so this is the shape that distinguishes
     * whole-column inference from sampling - without needing 622 rows to do it.
     */
    test("headerless CSV auto-detects columns and dates and imports with no errors", async ({
        page
    }) => {
        await createNewIdentity(page);

        let csvPath: string;

        await test.step("upload a headerless CSV", async () => {
            await goToImportNew(page);
            csvPath = createTestFile(HEADERLESS_CSV_CONTENT, "csv");

            const fileInput = page.locator('input[type="file"]');
            await fileInput.setInputFiles(csvPath);

            await expect(page.getByText(/12 rows/i)).toBeVisible({ timeout: 15_000 });
        });

        await test.step("columns are mapped without the user invoking detection", async () => {
            await page.getByRole("tab", { name: /Columns/i }).click();
            // Never clicks Auto-detect: detection must already have run on load.
            await expect(page.getByText(/All required fields mapped/i)).toBeVisible({
                timeout: 15_000
            });
        });

        await test.step("the date format is detected as day-first from the column", async () => {
            await page.getByRole("tab", { name: /Format/i }).click();
            await expect(page.getByRole("combobox", { name: /Date Format/i })).toContainText(
                "15/01/2024"
            );
        });

        await test.step("no row is reported as an error", async () => {
            const summary = page.getByText("Errors", { exact: true }).locator("xpath=..");
            await expect(summary).toContainText("0", { timeout: 15_000 });
        });

        await test.step("the six summary categories are present and partition the total", async () => {
            const counts = await readSummaryCounts(page);

            expect(counts.totalRows).toBe(12);
            expect(counts.errors).toBe(0);
            expect(
                counts.valid +
                    counts.errors +
                    counts.duplicates +
                    counts.oldNew +
                    counts.oldDuplicates
            ).toBe(counts.totalRows);
        });

        await test.step("all twelve rows import, including the leading-plus amounts", async () => {
            await page.getByRole("tab", { name: /Account/i }).click();
            const accountSelect = page.locator("#account-select");
            await accountSelect.click();
            await page.getByRole("option", { name: /Default/i }).click();

            const importButton = page.getByRole("button", { name: /Import 12 Transactions/i });
            await expect(importButton).toBeEnabled({ timeout: 15_000 });
            await importButton.click();

            await expect(page).toHaveURL(/\/transactions/);
            await expect(page.getByText("12 transactions")).toBeVisible({ timeout: 15_000 });
            // The row whose quoted description carries a comma kept its columns.
            await expect(
                page.getByRole("row", { name: /PAYMENT RECEIVED, THANK YOU/i })
            ).toBeVisible();
        });

        await test.step("cleanup", async () => {
            fs.unlinkSync(csvPath);
        });
    });

    /**
     * UR-008 — re-importing the same activity must name WHY each row is
     * excluded. A single "old" bucket cannot say whether a row was skipped for
     * its age or for being one the user already has.
     */
    test("re-import names old-new and old-duplicate separately and still partitions", async ({
        page
    }) => {
        await createNewIdentity(page);

        let firstPath: string;
        let secondPath: string;

        await test.step("import the activity once", async () => {
            await goToImportNew(page);
            firstPath = createTestFile(HEADERLESS_CSV_CONTENT, "csv");

            await page.locator('input[type="file"]').setInputFiles(firstPath);
            await expect(page.getByText(/12 rows/i)).toBeVisible({ timeout: 15_000 });

            await page.getByRole("tab", { name: /Account/i }).click();
            await page.locator("#account-select").click();
            await page.getByRole("option", { name: /Default/i }).click();

            const importButton = page.getByRole("button", { name: /Import 12 Transactions/i });
            await expect(importButton).toBeEnabled({ timeout: 15_000 });
            await importButton.click();
            await expect(page).toHaveURL(/\/transactions/);
            await expect(page.getByText("12 transactions")).toBeVisible({ timeout: 15_000 });
        });

        await test.step("re-import the same file and read the six counts", async () => {
            await goToImportNew(page);
            secondPath = createTestFile(HEADERLESS_CSV_CONTENT, "csv");

            await page.locator('input[type="file"]').setInputFiles(secondPath);
            await expect(page.getByText(/12 rows/i)).toBeVisible({ timeout: 15_000 });

            const counts = await readSummaryCounts(page);

            expect(counts.totalRows).toBe(12);
            expect(counts.errors).toBe(0);
            // Every row is now known, so none is merely "valid".
            expect(counts.valid).toBe(0);
            expect(
                counts.valid +
                    counts.errors +
                    counts.duplicates +
                    counts.oldNew +
                    counts.oldDuplicates
            ).toBe(counts.totalRows);
        });

        await test.step("cleanup", async () => {
            fs.unlinkSync(firstPath);
            fs.unlinkSync(secondPath);
        });
    });
});

async function pasteTable(target: Locator, text: string) {
    await target.evaluate((element, content) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", content);
        element.dispatchEvent(
            new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true })
        );
    }, text);
}

test("clipboard tables reach the last row with a bounded preview", async ({ page }) => {
    await createNewIdentity(page);
    await goToImports(page);
    const content = [
        "Date,Description,Amount",
        ...Array.from({ length: 5000 }, (_, i) => `2026-07-25,"Shop, ${i}",12.00`)
    ].join("\n");
    await page.evaluate((text) => {
        Object.defineProperty(navigator.clipboard, "readText", { value: async () => text });
    }, content);
    await page.getByRole("button", { name: "Paste", exact: true }).click();
    async function verifyPreview() {
        const viewport = page.getByRole("region", { name: "Import preview" });
        await expect(viewport.getByText("Shop, 0", { exact: true }).first()).toBeVisible();
        for (const height of [720, 1440, 900]) {
            await page.setViewportSize({ width: 1440, height });
            await expect
                .poll(() =>
                    viewport.evaluate((el) =>
                        Math.abs(window.innerHeight - el.getBoundingClientRect().bottom)
                    )
                )
                .toBeLessThan(32);
            await expect
                .poll(() => viewport.evaluate((el) => el.clientHeight))
                .toBeGreaterThan(height - 380);
            await viewport.evaluate((el) => {
                el.scrollTop = el.scrollHeight;
            });
            await expect(
                viewport.getByText("Shop, 4999", { exact: true }).first()
            ).toBeInViewport();
            await expect(viewport.getByLabel(/^Map column 1:/)).toBeInViewport();
            const visible = await viewport.evaluate((el) => Math.ceil(el.clientHeight / 32));
            await expect
                .poll(() => viewport.locator("tbody tr").count())
                .toBeLessThan(visible + 16);
            await viewport.evaluate((el) => {
                el.scrollTop = 0;
            });
            await expect(
                viewport.getByText("Shop, " + (visible - 6), { exact: true }).first()
            ).toBeInViewport();
        }
        await expect(viewport.getByText("Shop, 0", { exact: true }).first()).toBeInViewport();
    }
    await verifyPreview();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/imports$/);
    await goToImportNew(page);
    await page
        .locator("input[type=file]")
        .setInputFiles({ name: "large.csv", mimeType: "text/csv", buffer: Buffer.from(content) });
    await verifyPreview();
});

test("grid paste remembers the template and replaces only the unchanged batch", async ({
    page
}) => {
    await createNewIdentity(page);
    await goToTransactions(page);
    const target = page.getByTestId("transaction-import-drop-target");
    const paste = (shop: string) =>
        pasteTable(target, `Date\tDescription\tAmount\tOther\n2026-07-25\t${shop}\t12.00\t31.00`);
    const confirm = page.getByRole("button", { name: /Import 1 Transaction/i });
    await paste("First shop");
    await page.getByRole("button", { name: "Save current settings as template" }).click();
    await page.getByLabel("New Template Name").fill("Checking sheet");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await confirm.click();
    await expect(page).toHaveURL(/transactions$/);
    const first = page.getByRole("row", { name: /First shop/ });
    await expect(first).toBeVisible();
    await reloadPage(page);
    await expect(first).toBeVisible();
    await paste("Second shop");
    const second = page.getByRole("row", { name: /Second shop/ });
    await expectTransactionCellDisplay(second, "amount", "12.00");
    await expect(page.getByRole("region", { name: "Notifications" })).toContainText(
        "Checking sheet"
    );
    const unrelated = await activateTransactionEditor(first, "amount");
    await unrelated.fill("19.00");
    await unrelated.press("Enter");
    const change = page.getByRole("button", { name: "Change template" });
    await change.click();
    await page.getByLabel(/^Map column 3:/).selectOption("__ignore__");
    await page.getByLabel(/^Map column 4/).selectOption("amount");
    await confirm.click();
    await expect(page).toHaveURL(/transactions$/);
    await expectTransactionCellDisplay(second, "amount", "31.00");
    await expectTransactionCellDisplay(first, "amount", "19.00");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expectTransactionCellDisplay(second, "amount", "12.00");
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(page).toHaveURL(/transactions$/);
    await expectTransactionCellDisplay(second, "amount", "31.00");
    await paste("Third shop");
    const third = page.getByRole("row", { name: /Third shop/ });
    await expectTransactionCellDisplay(third, "amount", "31.00");
    const editor = await activateTransactionEditor(third, "amount");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() => navigator.clipboard.writeText("40.00"));
    await editor.selectText();
    await editor.press("Control+v");
    await expect(editor).toHaveValue("40.00");
    await editor.press("Enter");
    await change.click();
    await confirm.click();
    await expect(page.getByRole("alert").filter({ hasText: /changed/ })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expectTransactionCellDisplay(third, "amount", "40.00");
    await paste("Second shop");
    await expect(second.getByTitle("Potential duplicate")).toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(second.getByTitle("Potential duplicate")).toHaveCount(0);
    await expect(second).toHaveCount(1);
    await pasteTable(target, "Date,Amount,Description\n2026-07-25,not-money,Invalid");
    await expect(page.getByRole("button", { name: /Import 0 Transactions/ })).toBeDisabled();
});

test("Imports Paste reads clipboard text on click and falls back to keyboard paste on denial", async ({
    page
}) => {
    await createNewIdentity(page);
    await goToImports(page);
    const content = "Date\tDescription\tAmount\n2026-06-30\tCorner cafe\t-16.08";
    await page.evaluate((text) => {
        Object.defineProperty(navigator.clipboard, "readText", {
            value: async () => text,
            configurable: true
        });
    }, content);
    const button = page.getByRole("button", { name: "Paste", exact: true });
    await button.click();
    await expect(page.getByRole("region", { name: "Import preview" })).toContainText("Corner cafe");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(button).toBeVisible();
    await page.evaluate(() => {
        Object.defineProperty(navigator.clipboard, "readText", {
            value: async () => {
                throw new DOMException("Denied", "NotAllowedError");
            }
        });
    });
    await button.click();
    const input = page.getByRole("textbox", { name: "Paste transactions" });
    await expect(input).toBeFocused();
    await pasteTable(input, content);
    await expect(page.getByRole("region", { name: "Import preview" })).toContainText("Corner cafe");
});

for (const source of ["CSV", "paste"]) {
    async function openStatement(page: Page, content: string) {
        if (source === "paste") {
            await goToTransactions(page);
            await pasteTable(page.getByTestId("transaction-import-drop-target"), content);
        } else {
            await goToImportNew(page);
            await page.locator("input[type=file]").setInputFiles({
                name: "activity.csv",
                mimeType: "text/csv",
                buffer: Buffer.from(content.replaceAll("\t", ","))
            });
        }
    }
    test(`${source} maps person percentages to the preview and saved transaction`, async ({
        page
    }) => {
        await createNewIdentity(page);
        await goToPeople(page);
        await addPerson(page, "Alex");
        const content =
            "Date\tDescription\tAmount\tMy share\tTheir share\n2026-07-02\tMarket\t-50.00\t60%\t40";
        await openStatement(page, content);
        await page.getByLabel(/^Map column 4:/).selectOption({ label: "Me %" });
        await page.getByLabel(/^Map column 5:/).selectOption({ label: "Alex %" });
        const preview = page.getByRole("region", { name: "Import preview" });
        await expect(preview).toContainText("Me 60%");
        await expect(preview).toContainText("Alex 40%");
        await page.getByRole("button", { name: /Import 1 Transaction/ }).click();
        await expect(page).toHaveURL(/transactions$/);
        const row = await stableTransactionRow(page.getByRole("row", { name: /Market/ }));
        await expect(await allocationGridCell(row, "Alex")).toContainText("40%");
    });
    test(`${source} supports split debit and credit and both signed conventions`, async ({
        page
    }) => {
        await createNewIdentity(page);
        const open = (content: string) => openStatement(page, content);
        const header = "   \tDescription\tDebit\tCredit\tBalance\tCategory";
        await open(
            header + "\n30/06/2026\tCafe\t-$16.08\t\t$0.00\n01/07/2026\tRefund\t\t$3.20\t$0.00"
        );
        const third = page.getByLabel(/^Map column 3:/);
        await expect(third).toHaveValue("debit");
        await expect(page.getByLabel(/^Map column 4:/)).toHaveValue("credit");
        await page.getByRole("tab", { name: /Account/i }).click();
        await expect(page.locator("#account-select")).toContainText("Default");
        await expect(page.getByText(/No account ID found/i)).toHaveCount(0);
        await page.getByRole("tab", { name: /Columns/ }).click();
        await expect(page.getByText("All required fields mapped")).toBeVisible();
        const confirm = page.getByRole("button", { name: /Import 2 Transactions/ });
        await confirm.click();
        await expect(page).toHaveURL(/transactions$/);
        await expectTransactionCellDisplay(
            page.getByRole("row", { name: /Cafe/ }),
            "amount",
            "-16.08"
        );
        await expectTransactionCellDisplay(
            page.getByRole("row", { name: /Refund/ }),
            "amount",
            "3.20"
        );
        await open(
            "Date\tDescription\tAmount\n2026-07-02\tDeposit\t-42.60\n2026-07-03\tPurchase\t+25.10"
        );
        await expect(third).toHaveValue("amount");
        const preview = page.getByRole("region", { name: "Import preview" });
        await expect(preview).toContainText("−42.60");
        await third.selectOption("invertedAmount");
        await expect(preview).toContainText("+42.60");
        await confirm.click();
        await expect(page).toHaveURL(/transactions$/);
        await expectTransactionCellDisplay(
            page.getByRole("row", { name: /Deposit/ }),
            "amount",
            "42.60"
        );
        await expectTransactionCellDisplay(
            page.getByRole("row", { name: /Purchase/ }),
            "amount",
            "-25.10"
        );
        if (source === "paste") {
            await pasteTable(
                page.getByTestId("transaction-import-drop-target"),
                "Date\tDescription\tAmount\n2026-07-05\tNew deposit\t-10.00"
            );
            await expectTransactionCellDisplay(
                page.getByRole("row", { name: /New deposit/ }),
                "amount",
                "10.00"
            );
        }
    });
    test(`${source} nets repeated debit and credit columns with both signed conventions`, async ({
        page
    }) => {
        await createNewIdentity(page);
        const preview = page.getByRole("region", { name: "Import preview" });
        await openStatement(
            page,
            "Date\tDescription\tGoods\tFee\tRefund\tRebate\tAdjustment\tReversal\n" +
                "2026-07-06\tMarket settlement\t-12.34\t3.23\t-4.20\t1.11\t-2.34\t-0.50"
        );
        const mappings = [
            "Debit (Absolute Value)",
            "Debit (Absolute Value)",
            "Credit (Absolute Value)",
            "Credit (Absolute Value)",
            "Amount (− Debit)",
            "Amount (− Credit)"
        ];
        for (const [index, label] of mappings.entries()) {
            await page.getByLabel(new RegExp(`^Map column ${index + 3}:`)).selectOption({ label });
        }
        await expect(preview).toContainText("−12.10");
        await page.getByRole("button", { name: /Import 1 Transaction/ }).click();
        await expect(page).toHaveURL(/transactions$/);
        await expectTransactionCellDisplay(
            page.getByRole("row", { name: /Market settlement/ }),
            "amount",
            "-12.10"
        );
    });
}

test("review repeated pastes by copy and resolve only checked groups in one undo", async ({
    page
}) => {
    await createNewIdentity(page);
    await goToTransactions(page);
    const target = page.getByTestId("transaction-import-drop-target");
    const paste = () =>
        pasteTable(
            target,
            "Date\tDescription\tAmount\n2026-07-25\tCafe\t12.00\n2026-07-25\tPark\t13.00\n2026-07-25\tFuel\t14.00"
        );
    await paste();
    await page.getByRole("button", { name: /Import 3 Transactions/i }).click();
    await expect(page).toHaveURL(/transactions$/);
    const cafe = page.getByRole("row", { name: /Cafe/ });
    const park = page.getByRole("row", { name: /Park/ });
    const fuel = page.getByRole("row", { name: /Fuel/ });
    const badge = cafe.getByTitle("Potential duplicate");
    await paste();
    await expect(badge).toHaveText("1");
    await paste();
    await expect(badge).toHaveText("2");
    await badge.hover();
    const review = page.getByRole("dialog", { name: "Review duplicates" });
    await expect(review.getByText("All rows are the same")).toBeVisible();
    await review.hover();
    await expect(review.getByText("Copy 2", { exact: true })).toBeVisible();
    await review.getByRole("button", { name: "Delete copy 2" }).click();
    await expect(badge).toHaveText("1");
    await review.getByRole("button", { name: "Keep copy 1" }).click();
    await expect(cafe).toHaveCount(2);
    await expect(badge).toHaveCount(0);
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.click();
    await expect(badge).toHaveText("1");
    await undo.click();
    await expect(badge).toHaveText("2");
    const select = async () => {
        for (const row of [cafe, park])
            await row.getByRole("checkbox", { name: "Select transaction" }).click();
        await page
            .getByTestId("bulk-edit-toolbar")
            .getByRole("button", { name: "Duplicates", exact: true })
            .click();
    };
    await select();
    const bulk = page.getByRole("dialog", { name: "Selected duplicates" });
    await expect(bulk).toContainText("4 suspected duplicates");
    await bulk.getByRole("button", { name: "Delete all duplicates" }).click();
    await bulk.getByRole("button", { name: "Confirm deletion" }).click();
    await expect(page.getByTitle("Potential duplicate")).toHaveCount(1);
    await expect(fuel.getByTitle("Potential duplicate")).toHaveText("2");
    await expect(cafe).toHaveCount(1);
    await undo.click();
    await expect(badge).toHaveText("2");
    await select();
    await bulk.getByRole("button", { name: "Keep all duplicates" }).click();
    await expect(cafe).toHaveCount(3);
    await expect(park).toHaveCount(3);
    await expect(fuel).toHaveCount(1);
    await undo.click();
    await expect(badge).toHaveText("2");
    await pasteTable(target, "Date\tDescription\tAmount\n2026-07-25\tCAFE\t12.00");
    await expect(badge).toHaveText("3");
    await badge.click();
    await expect(review.getByText("Identical", { exact: true })).toHaveCount(2);
    await expect(review.getByRole("cell", { name: "Description Cafe → CAFE" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(review).toHaveCount(0);
});
