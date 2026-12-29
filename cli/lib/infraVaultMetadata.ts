import type { Item } from "@1password/sdk";

import { obtainInfrastructureToken, type InfrastructureRequest } from "./infraRequest";

const sensitiveLabel =
    /password|credential|secret|private.?key|recovery|seed|otp|card.?number|security.?code|api.?key|access.?token/i;
const displayLabel = /^(?:user.?name|email|url|website|name|token.?name|label)$/i;
const ordinaryType = (type: string) => ["Text", "Email", "Url"].includes(type);

/** Reduce full SDK items in memory before any value reaches console output. */
export const vaultMetadata = (items: readonly Item[]) => {
    const secrets = items
        .flatMap((item) =>
            item.fields
                .filter(
                    (field) =>
                        !ordinaryType(field.fieldType) ||
                        sensitiveLabel.test(`${field.id} ${field.title}`) ||
                        !displayLabel.test(field.title)
                )
                .map((field) => field.value)
        )
        .filter((value) => value.length > 0)
        .sort((a, b) => b.length - a.length);
    const redact = (value: string): string => {
        const scrubbed = secrets.reduce(
            (text, secret) => text.split(secret).join("[REDACTED]"),
            value
        );
        return scrubbed
            .replace(/-----BEGIN[\s\S]*?-----END[^\n]*-----/g, "[REDACTED]")
            .replace(
                /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|ops_[A-Za-z0-9_.-]+|sb_secret_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,
                "[REDACTED]"
            )
            .replace(/https?:\/\/[^\s<>]+/g, (url) => {
                try {
                    const parsed = new URL(url);
                    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
                } catch {
                    return "[URL withheld]";
                }
            });
    };
    return items.map((item) => ({
        title: redact(item.title),
        category: item.category,
        notes: redact(item.notes),
        websites: item.websites.map((website) => redact(website.url)),
        fields: item.fields
            .filter(
                (field) =>
                    ordinaryType(field.fieldType) &&
                    !sensitiveLabel.test(`${field.id} ${field.title}`)
            )
            .map((field) => ({
                label: redact(field.title),
                type: field.fieldType,
                ...(displayLabel.test(field.title) ? { value: redact(field.value) } : {})
            }))
    }));
};

export const inspectVaultMetadata = async (request: InfrastructureRequest): Promise<number> => {
    const answer = await obtainInfrastructureToken(request);
    if (answer.kind !== "entered") return 1;
    try {
        const { createClient } = await import("@1password/sdk");
        const client = await createClient({
            auth: answer.secret,
            integrationName: "moneyflow-infra",
            integrationVersion: "1.0.0"
        });
        const vaults = (await client.vaults.list()).filter((vault) => vault.title === "MoneyTag");
        const vault = vaults[0];
        if (vaults.length !== 1 || vault == null) {
            console.error("Expected exactly one MoneyTag vault; no metadata emitted.");
            return 1;
        }
        const listed = (await client.items.list(vault.id)).filter(
            (item) => item.state === "active"
        );
        const items = await Promise.all(listed.map((item) => client.items.get(vault.id, item.id)));
        console.log(JSON.stringify({ activeItems: items.length, items: vaultMetadata(items) }));
        return 0;
    } catch {
        console.error("Vault metadata inspection failed; SDK details withheld.");
        return 1;
    }
};
