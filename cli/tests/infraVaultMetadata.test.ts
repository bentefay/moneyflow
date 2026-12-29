import { ItemCategory, ItemFieldType, type Item } from "@1password/sdk";
import { describe, expect, it } from "vitest";

import { vaultMetadata } from "../lib/infraVaultMetadata";

const item: Item = {
    id: "id",
    vaultId: "vault",
    title: "MoneyTag GitHub",
    category: ItemCategory.Password,
    notes: "MoneyFlow notes. concealed-canary https://user:pass@example.com/path?token=hidden#hidden ghp_ABC123456789",
    tags: [],
    fields: [
        {
            id: "password",
            title: "Password",
            fieldType: ItemFieldType.Concealed,
            value: "concealed-canary"
        },
        {
            id: "credential",
            title: "Credential",
            fieldType: ItemFieldType.Text,
            value: "text-secret-canary"
        },
        {
            id: "token-name",
            title: "Token name",
            fieldType: ItemFieldType.Text,
            value: "moneyflow-pulumi"
        },
        { id: "username", title: "Username", fieldType: ItemFieldType.Text, value: "bentefay" },
        {
            id: "other",
            title: "Other",
            fieldType: ItemFieldType.Text,
            value: "unknown-secret-canary"
        },
        { id: "otp", title: "OTP", fieldType: ItemFieldType.Totp, value: "totp-canary" }
    ],
    sections: [],
    websites: [],
    version: 1,
    files: [],
    createdAt: new Date(0),
    updatedAt: new Date(0)
};

describe("vault metadata boundary", () => {
    it("excludes concealed, credential and unknown text values while retaining token names and usernames", () => {
        const output = JSON.stringify(vaultMetadata([item]));
        for (const secret of [
            "concealed-canary",
            "text-secret-canary",
            "unknown-secret-canary",
            "totp-canary",
            "ghp_ABC123456789",
            "user:pass",
            "token=hidden",
            "#hidden"
        ])
            expect(output).not.toContain(secret);
        expect(output).toContain("moneyflow-pulumi");
        expect(output).toContain("bentefay");
        expect(output).toContain("https://example.com/path");
        expect(output).toContain("MoneyFlow notes");
    });
    it("scrubs credential occurrences across item notes without mutating SDK input", () => {
        const output = JSON.stringify(
            vaultMetadata([item, { ...item, notes: "text-secret-canary unknown-secret-canary" }])
        );
        expect(output).not.toContain("text-secret-canary");
        expect(output).not.toContain("unknown-secret-canary");
        expect(item.notes).toContain("concealed-canary");
    });
});
