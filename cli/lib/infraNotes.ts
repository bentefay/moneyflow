import { readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { Item } from "@1password/sdk";

import { administrationItem, pulumiSupabaseItem } from "../../infra/secrets";
import type { ExitCode } from "./exec";
import type { InfrastructureRequest } from "./infraRequest";
import { obtainInfrastructureToken } from "./infraRequest";
import { repoRoot } from "./paths";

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

const readTemplate = (filename: string) =>
    readFileSync(path.join(repoRoot, "infra", "1password-notes", filename), "utf8").trimEnd();

export const databaseAdministrationNote = readTemplate("supabase-database-administration.txt");

const usageHeading = "MoneyTag infrastructure — access and usage";

export const infrastructureNotes = legacyInfrastructureNotes.map((note) => {
    const filename = note.title.toLowerCase().replaceAll(" ", "-") + ".txt";
    const template = readTemplate(filename);
    const sections = template.split(usageHeading + "\n");
    const description = sections[1];
    if (sections.length !== 2 || !description?.trim())
        throw new Error("Invalid infrastructure note template");
    return {
        oldTitle: note.title,
        title: note.title === "Supabase" ? pulumiSupabaseItem : `MoneyTag ${note.title}`,
        legacyDescription: note.description,
        template,
        description
    };
});

const legacyGithubBlock =
    "MoneyFlow infrastructure — access and usage\nAccess: reported configuration is a fine-grained token for bentefay/moneyflow with Administration read/write and Metadata read. These permissions have not been independently re-audited.\nUsed by: the explicit Pulumi GitHub provider to manage repository settings and planned main-branch rules. Not used by the application at runtime or to deploy application builds.";

export const cleanAuditedNotes = (notes: string): string => {
    const replacements = [
        [legacyGithubBlock, ""],
        [
            "Supabase access token used by Pulumi via op run; never saved to disk.",
            "Supabase access token read by run infra through the 1Password SDK; scoped children receive credentials through private temporary files under the runtime directory when available, removed after use."
        ],
        [
            "Vercel API token used by Pulumi via op run; never saved to disk.",
            "Vercel API token read by run infra through the 1Password SDK; scoped children receive credentials through private temporary files under the runtime directory when available, removed after use."
        ],
        [
            "Fine-grained GitHub token used by Pulumi via op run to manage repo settings and the ruleset on main; never saved to disk.",
            "Fine-grained GitHub token read by run infra through the 1Password SDK to manage repository settings and the main ruleset; scoped children use private temporary files under the runtime directory when available, removed after use."
        ],
        [
            "Pulumi Cloud access token, used via op run instead of pulumi login so no token is saved to ~/.pulumi/credentials.json.",
            "Pulumi Cloud access token read through the 1Password SDK by run infra; Pulumi login uses a private temporary runtime directory rather than the user's normal credentials file."
        ],
        [
            "4. Scope: the moneyflow project (jyzsetsvvhawrbmhzyas), or failing that its organisation.",
            "4. Project: jyzsetsvvhawrbmhzyas."
        ],
        [
            "Password for the postgres role of the production Supabase project moneyflow (jyzsetsvvhawrbmhzyas).",
            "Password for the postgres role of production Supabase project jyzsetsvvhawrbmhzyas."
        ],
        [
            "3. Repository access: Only select repositories > bentefay/moneyflow.",
            "3. Repository access: Only select repositories > bentefay/moneytag."
        ],
        [
            "4. Repository permissions:\n   - Administration: Read and write (repo settings and the ruleset on main)\n   - Metadata: Read-only (required, added automatically)\n   - Everything else: No access. No Environments, Secrets or Variables: nothing goes into GitHub secrets.\n   If a Pulumi import fails with a 403 naming another feature, add only that permission, read-only.",
            "4. Repository permissions: Administration, Contents/code and Pull requests read/write; Metadata read. No user permissions. Do not broaden permissions without review."
        ],
        [
            "3. Scope: team bens-projects-6a7cb393 (not Full Account). Team scope because Pulumi may manage domains.",
            "3. Team: bens-projects-6a7cb393."
        ],

        [
            "Access: reported configuration is project-scoped to moneytag in team bens-projects-6a7cb393. These permissions have not been independently re-audited.",
            "Access: Vercel API for production infrastructure in team bens-projects-6a7cb393."
        ]
    ];
    const updated = replacements.reduce(
        (text, [before, after]) =>
            before == null || after == null ? text : text.split(before).join(after),
        notes
    );
    return updated
        .replace(/moneyflow\/production(?: stack)?/gi, "production Pulumi stack")
        .replace(/moneyflow|moneythread/gi, "MoneyTag")
        .split("\n")
        .filter(
            (line) =>
                !/verif|audit|previous.*scope|earlier.*scope|stored label|provider-side token/i.test(
                    line
                )
        )
        .join("\n");
};

export const appendInfrastructureNotes = (
    existing: string,
    description: string,
    legacyDescription?: string
): string => {
    const block = `MoneyTag infrastructure — access and usage\n${description}`;
    // Replace complete managed blocks here; the separately authorized cleanup normalizes old branding.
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

const tokenLabelItems = new Set(["Pulumi", "GitHub", "Vercel", "Supabase"]);

export const renamedTokenFields = (item: Item, service: string): Item["fields"] | undefined => {
    if (!tokenLabelItems.has(service)) return item.fields;
    const targets = item.fields.filter((field) => field.title === "token name");
    const target = targets[0];
    if (
        targets.length !== 1 ||
        target == null ||
        target.fieldType !== "Text" ||
        !["moneyflow-pulumi", "moneytag-pulumi"].includes(target.value)
    )
        return undefined;
    return item.fields.map((field) =>
        field === target ? { ...field, value: "moneytag-pulumi" } : field
    );
};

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
    // The separate database administration item has never needed the legacy rename.
    const administrators = active.filter((item) => item.title === administrationItem);
    const targets = infrastructureNotes.map((note) => ({
        note,
        matches: active.filter((item) => item.title === note.oldTitle || item.title === note.title)
    }));
    if (
        administrators.length > 1 ||
        active.length !== infrastructureNotes.length + administrators.length ||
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
            const fields = renamedTokenFields(before, note.oldTitle);
            if (fields == null) return undefined;
            const description = cleanAuditedNotes(note.description);
            const ordinary = before.fields.filter(
                (field) =>
                    ["Text", "Url", "Email"].includes(field.fieldType) &&
                    field.title !== "token name" &&
                    !/password|secret|credential|key/i.test(`${field.id} ${field.title}`)
            );
            if (
                ordinary.some((field) =>
                    /moneyflow|moneythread/i.test(`${field.title} ${field.value}`)
                ) ||
                before.websites.some((site) => /moneyflow|moneythread/i.test(site.url))
            ) {
                console.error(
                    `run infra: additional nonsecret branding field on ${note.title}; no changes.`
                );
                return undefined;
            }
            const cleaned = cleanAuditedNotes(before.notes);
            const desiredBlock = `MoneyTag infrastructure — access and usage\n${description}`;
            const previousDescriptions = [
                note.description,
                cleanAuditedNotes(note.description)
            ].flatMap((text) => [
                text,
                text.replaceAll("bentefay/moneytag", "bentefay/moneythread")
            ]);
            const migratedNotes = cleaned.includes(desiredBlock)
                ? cleaned
                : previousDescriptions.reduce(
                      (text, previous) =>
                          text.includes(desiredBlock)
                              ? text
                              : text.replaceAll(
                                    `MoneyTag infrastructure — access and usage\n${previous}`,
                                    desiredBlock
                                ),
                      cleaned
                  );
            return {
                fields,
                note,
                before,
                notes: appendInfrastructureNotes(migratedNotes, description, note.legacyDescription)
            };
        })
    );
    if (prepared.some((target) => target == null)) {
        console.error("run infra: item identity changed during preflight; nothing changed.");
        return 1;
    }
    for (const target of prepared) {
        if (target == null) return 1;
        const { note, before, notes, fields } = target;
        const expected = { ...before, title: note.title, notes, fields };
        console.log(`1Password: updating and verifying ${note.title}.`);
        if (!isDeepStrictEqual(expected, before)) await items.put(expected);
        const after = await items.get(vaultId, before.id);
        if (
            !isDeepStrictEqual(
                { ...expected, version: after.version, updatedAt: after.updatedAt },
                after
            )
        ) {
            console.error(`run infra: verification failed for ${note.title}; stopping.`);
            return 1;
        }
        console.log(`Verified title, notes and unchanged secret fields: ${note.title}`);
    }
    return 0;
};

const creationSection = (notes: string) => {
    const starts = [...notes.matchAll(/^How to create or rotate:?\r?$/gm)];
    const start = starts[0]?.index;
    const end = notes.indexOf(usageHeading);
    if (
        starts.length !== 1 ||
        start == null ||
        end <= start ||
        notes.lastIndexOf(usageHeading) !== end
    )
        return undefined;
    return { start, end };
};

export const replaceSupabaseCreationInstructions = (notes: string): string | undefined => {
    const template = infrastructureNotes.find((item) => item.oldTitle === "Supabase")?.template;
    const section = creationSection(notes);
    if (!template || !section) return undefined;
    const source = creationSection(template);
    if (!source) return undefined;
    return (
        notes.slice(0, section.start) +
        template.slice(source.start, source.end) +
        notes.slice(section.end)
    );
};

export const updateSupabaseInstructions = async (
    items: ItemAccess,
    vaultId: string
): Promise<ExitCode> => {
    const matches = (await items.list(vaultId)).filter(
        (item) => item.state === "active" && item.title === pulumiSupabaseItem
    );
    const target = matches[0];
    if (matches.length !== 1 || target == null) return 1;
    const before = await items.get(vaultId, target.id);
    if (before.title !== target.title || before.id !== target.id || before.vaultId !== vaultId)
        return 1;
    const notes = replaceSupabaseCreationInstructions(before.notes);
    if (notes == null) {
        console.error("Supabase creation section is missing or ambiguous; nothing changed.");
        return 1;
    }
    const expected = { ...before, notes };
    if (notes !== before.notes) await items.put(expected);
    const after = await items.get(vaultId, target.id);
    if (
        !isDeepStrictEqual(
            { ...expected, version: after.version, updatedAt: after.updatedAt },
            after
        )
    ) {
        console.error("Supabase notes readback failed; details withheld.");
        return 1;
    }
    console.log("Updated Supabase creation instructions; all other item fields unchanged.");
    return 0;
};

/** Item values stay in memory; errors deliberately omit SDK payloads, which can contain secrets. */
export const annotateInfraSecrets = async (
    request: InfrastructureRequest,
    target?: "supabase"
): Promise<ExitCode> => {
    const answer = await obtainInfrastructureToken(request);
    if (answer.kind !== "entered") {
        console.error("run infra: notes update stopped because no token was received.");
        return 1;
    }
    try {
        const { createClient } = await import("@1password/sdk");
        const client = await createClient({
            auth: answer.secret,
            integrationName: "moneytag-infra",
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
        return target === "supabase"
            ? await updateSupabaseInstructions(client.items, vault.id)
            : await migrateInfrastructureItems(client.items, vault.id);
    } catch {
        console.error(
            "run infra: notes update failed. Earlier verified items may have been updated; no secret details are logged."
        );
        return 1;
    }
};
