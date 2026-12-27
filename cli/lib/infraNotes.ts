import { isDeepStrictEqual } from "node:util";

import type { Item } from "@1password/sdk";

import type { ExitCode } from "./exec";
import { askForSecret } from "./secretPrompt";

export const infrastructureNotes = [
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
            "Access: reported configuration is a fine-grained token for bentefay/moneyflow with Administration read/write and Metadata read. These permissions have not been independently re-audited.\nUsed by: the explicit Pulumi GitHub provider to manage repository settings and planned main-branch rules. Not used by the application at runtime or to deploy application builds."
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

export const appendInfrastructureNotes = (existing: string, description: string): string => {
    const block = `MoneyFlow infrastructure — access and usage\n${description}`;
    return existing.includes(block)
        ? existing
        : `${existing}${existing.length > 0 ? "\n\n" : ""}${block}`;
};

export const sameItemExceptNotesAndRevision = (before: Item, after: Item): boolean =>
    isDeepStrictEqual(
        { ...before, notes: after.notes, version: after.version, updatedAt: after.updatedAt },
        after
    );

/** Item values stay in memory; errors deliberately omit SDK payloads, which can contain secrets. */
export const annotateInfraSecrets = async (): Promise<ExitCode> => {
    const answer = await askForSecret({
        title: "MoneyFlow infrastructure notes",
        text: "Paste the MoneyFlow 1Password service account token with write access.\nThis updates access/usage notes on six infrastructure items only."
    });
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
        const vaults = (await client.vaults.list()).filter((vault) => vault.title === "MoneyFlow");
        const vault = vaults[0];
        if (vaults.length !== 1 || vault == null) {
            console.error(
                "run infra: expected exactly one accessible MoneyFlow vault; nothing changed."
            );
            return 1;
        }
        const items = await client.items.list(vault.id);
        // Resolve every target before writing, so missing or ambiguous names never cause a partial update.
        const targets = infrastructureNotes.map((note) => ({
            note,
            matches: items.filter((item) => item.title === note.title && item.state === "active")
        }));
        if (targets.some(({ matches }) => matches.length !== 1)) {
            console.error("run infra: missing or ambiguous infrastructure item; nothing changed.");
            return 1;
        }
        for (const { note, matches } of targets) {
            const target = matches[0];
            if (target == null) return 1;
            const before = await client.items.get(vault.id, target.id);
            const notes = appendInfrastructureNotes(before.notes, note.description);
            if (notes !== before.notes) await client.items.put({ ...before, notes });
            const after = await client.items.get(vault.id, target.id);
            if (after.notes !== notes || !sameItemExceptNotesAndRevision(before, after)) {
                console.error(`run infra: verification failed for ${note.title}; stopping.`);
                return 1;
            }
            console.log(`Verified notes and unchanged fields: ${note.title}`);
        }
        return 0;
    } catch {
        console.error(
            "run infra: notes update failed. Earlier verified items may have been updated; no secret details are logged."
        );
        return 1;
    }
};
