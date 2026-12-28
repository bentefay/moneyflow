import { isDeepStrictEqual } from "node:util";

import type { Item } from "@1password/sdk";

import type { ExitCode } from "./exec";
import type { InfrastructureRequest } from "./infraRequest";
import { obtainInfrastructureToken } from "./infraRequest";

const legacyInfrastructureNotes = [
    {
        title: "Pulumi",
        description:
            "Access: Pulumi Cloud as btefay. The token's effective permissions have not been independently verified; do not assume it is restricted to this project.\nUsed by: run infra to authenticate to Pulumi Cloud and read/update the moneyflow/production stack. This token does not decrypt stack secrets; the separate Pulumi Passphrase does."
    },
    {
        title: "Pulumi Passphrase",
        description:
            "Access: decrypts secret values in the MoneyFlow production Pulumi state when that state is available. Grants no service API access itself.\nUsed by: run infra for local encryption/decryption of stack secrets before storage in Pulumi Cloud. Keep this credential available for recovery. Do not change it independently of a coordinated Pulumi secrets-provider rotation."
    },
    {
        title: "GitHub",
        description:
            "Access: user-provided settings confirm a fine-grained token limited to bentefay/moneyflow with Administration, Contents/code and Pull requests read/write, plus Metadata read; no user permissions.\nUsed by: the explicit Pulumi GitHub provider to manage repository settings and planned main-branch rules. Also used for explicitly authorized PR release operations; merging main may trigger deployment. Not used by the application at runtime."
    },
    {
        title: "Vercel",
        description:
            "Access: reported configuration is project-scoped to moneyflow in team bens-projects-6a7cb393. These permissions have not been independently re-audited.\nUsed by: the explicit Pulumi Vercel provider to manage the existing project and planned production environment variables/build/protection settings. Application deployments use Vercel's GitHub integration."
    },
    {
        title: "Supabase",
        description:
            "Access: Supabase Management API. Effective token scope has not been independently verified; do not assume it is limited to one project.\nUsed by: the explicit Pulumi Supabase provider to manage production project jyzsetsvvhawrbmhzyas, including its database password, and planned API keys/settings. This is not the application's Supabase secret key or the database password."
    },
    {
        title: "Supabase DB password",
        description:
            "Access: production database administrator credential for Supabase project jyzsetsvvhawrbmhzyas, subject to database network access controls. This is a database password, not a Management API token.\nUsed by: Pulumi to set the project's databasePassword from this value. Retained for administrative recovery; not supplied to Vercel. Pulumi stores this value encrypted with the stack passphrase."
    }
] as const;

export const infrastructureNotes = legacyInfrastructureNotes.map((note) => ({
    oldTitle: note.title,
    title: `MoneyTag ${note.title}`,
    legacyDescription: note.description,
    description: note.description
        .replaceAll("MoneyFlow production", "MoneyTag production")
        .replaceAll("bentefay/moneyflow", "bentefay/moneytag")
        .replaceAll("project-scoped to moneyflow", "project-scoped to moneytag")
}));

export const appendInfrastructureNotes = (
    existing: string,
    description: string,
    legacyDescription?: string
): string => {
    const block = `MoneyTag infrastructure — access and usage\n${description}`;
    // Replace only a complete block that this command previously authored. User notes are opaque.
    const migrated =
        legacyDescription == null
            ? existing
            : existing.replaceAll(
                  `MoneyFlow infrastructure — access and usage\n${legacyDescription}`,
                  block
              );
    return migrated.includes(block)
        ? migrated
        : `${migrated}${migrated.length > 0 ? "\n\n" : ""}${block}`;
};

export const sameItemExceptTitleNotesAndRevision = (before: Item, after: Item): boolean =>
    isDeepStrictEqual(
        {
            ...before,
            title: after.title,
            notes: after.notes,
            version: after.version,
            updatedAt: after.updatedAt
        },
        after
    );

type ItemAccess = {
    list: (vaultId: string) => Promise<readonly { id: string; title: string; state: string }[]>;
    get: (vaultId: string, itemId: string) => Promise<Item>;
    put: (item: Item) => Promise<unknown>;
};

export const migrateInfrastructureItems = async (
    items: ItemAccess,
    vaultId: string
): Promise<ExitCode> => {
    console.log("1Password: listing migration targets.");
    const active = (await items.list(vaultId)).filter((item) => item.state === "active");
    const targets = infrastructureNotes.map((note) => ({
        note,
        matches: active.filter((item) => item.title === note.oldTitle || item.title === note.title)
    }));
    if (
        active.length !== infrastructureNotes.length ||
        targets.some(({ matches }) => matches.length !== 1)
    ) {
        console.error(
            `run infra: expected exactly six uniquely identified infrastructure items; found ${active.length} active items. Nothing changed.`
        );
        return 1;
    }
    // Fetch and validate every complete item before the first write; recheck titles against listing.
    console.log("1Password: reading six identified items before any writes.");
    const prepared = await Promise.all(
        targets.map(async ({ note, matches }) => {
            const target = matches[0];
            if (target == null) return undefined;
            const before = await items.get(vaultId, target.id);
            if (
                before.vaultId !== vaultId ||
                before.id !== target.id ||
                before.title !== target.title
            )
                return undefined;
            return {
                note,
                before,
                notes: appendInfrastructureNotes(
                    before.notes,
                    note.description,
                    note.legacyDescription
                )
            };
        })
    );
    if (prepared.some((target) => target == null)) {
        console.error("run infra: item identity changed during preflight; nothing changed.");
        return 1;
    }
    for (const target of prepared) {
        if (target == null) return 1;
        const { note, before, notes } = target;
        console.log(`1Password: updating and verifying ${note.title}.`);
        if (notes !== before.notes || note.title !== before.title)
            await items.put({ ...before, title: note.title, notes });
        const after = await items.get(vaultId, before.id);
        if (
            after.title !== note.title ||
            after.notes !== notes ||
            !sameItemExceptTitleNotesAndRevision(before, after)
        ) {
            console.error(`run infra: verification failed for ${note.title}; stopping.`);
            return 1;
        }
        console.log(`Verified title, notes and unchanged secret fields: ${note.title}`);
    }
    return 0;
};

/** Item values stay in memory; errors deliberately omit SDK payloads, which can contain secrets. */
export const annotateInfraSecrets = async (request: InfrastructureRequest): Promise<ExitCode> => {
    const answer = await obtainInfrastructureToken(request);
    if (answer.kind !== "entered") {
        console.error("run infra: notes update stopped because no token was received.");
        return 1;
    }
    try {
        const { createClient } = await import("@1password/sdk");
        const client = await createClient({
            auth: answer.secret,
            integrationName: "moneyflow-infra",
            integrationVersion: "1.0.0"
        });
        console.log("1Password: client initialized; locating MoneyTag vault.");
        const vaults = (await client.vaults.list()).filter((vault) => vault.title === "MoneyTag");
        const vault = vaults[0];
        if (vaults.length !== 1 || vault == null) {
            console.error(
                "run infra: expected exactly one accessible MoneyTag vault; nothing changed."
            );
            return 1;
        }
        return await migrateInfrastructureItems(client.items, vault.id);
    } catch {
        console.error(
            "run infra: notes update failed. Earlier verified items may have been updated; no secret details are logged."
        );
        return 1;
    }
};
