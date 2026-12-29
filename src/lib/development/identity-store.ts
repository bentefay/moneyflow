/** Server/CLI only. This local file contains plaintext recovery phrases for disposable identities. */
import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { z } from "zod";

import { normalizeMnemonic, splitMnemonic, validateSeedPhrase } from "../crypto/seed";
import { identitySummarySchema, type IdentitySummary } from "./enabled";

const storedIdentity = identitySummarySchema.extend({
    phrase: z
        .string()
        .max(512)
        .transform(normalizeMnemonic)
        .refine((phrase) => splitMnemonic(phrase).length === 12 && validateSeedPhrase(phrase))
});
type Identity = z.infer<typeof storedIdentity>;

export class IdentityStoreError extends Error {
    constructor(
        message: string,
        readonly status = 400
    ) {
        super(message);
    }
}

async function storePath(): Promise<string> {
    const directory = process.env.MONEYTAG_DEV_DIR || join(homedir(), ".local/share/moneytag-dev");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = await lstat(directory);
    if (
        !info.isDirectory() ||
        (info.mode & 0o077) !== 0 ||
        (process.getuid != null && info.uid !== process.getuid())
    ) {
        throw new IdentityStoreError(
            "Use a private directory owned by your user for developer identities.",
            500
        );
    }
    return join(directory, "identities.json");
}

function parseLibrary(value: unknown): Identity[] {
    const parsed = z.array(storedIdentity).safeParse(value);
    if (!parsed.success)
        throw new IdentityStoreError("Invalid developer identity or recovery phrase.");
    const identities = parsed.data;
    if (
        new Set(identities.map((item) => item.id)).size !== identities.length ||
        new Set(identities.map((item) => item.phrase)).size !== identities.length
    ) {
        throw new IdentityStoreError("This developer identity is already saved.", 409);
    }
    return identities;
}

function hasCode(error: unknown, code: string): boolean {
    return error instanceof Error && "code" in error && error.code === code;
}

async function load(file: string): Promise<Identity[]> {
    const contents = await readFile(file, "utf8").catch((error: unknown) => {
        if (hasCode(error, "ENOENT")) return "[]";
        throw error;
    });
    try {
        return parseLibrary(JSON.parse(contents));
    } catch {
        // JSON and schema diagnostics can contain the recovery phrase.
        throw new IdentityStoreError(
            "The developer identity file is invalid. No changes were made.",
            500
        );
    }
}

// Exclusive creation serializes writers across worktrees. Readers always see a complete version.
async function update(
    change: (current: readonly Identity[]) => readonly Identity[]
): Promise<void> {
    const file = await storePath();
    const pending = file + ".pending";
    for (let attempt = 0; attempt < 50; attempt++) {
        const handle = await open(pending, "wx", 0o600).catch((error: unknown) => {
            if (hasCode(error, "EEXIST")) return null;
            throw error;
        });
        if (handle == null) {
            await delay(20);
            continue;
        }
        try {
            try {
                const next = parseLibrary(change(await load(file)));
                await handle.writeFile(JSON.stringify(next));
                await handle.sync();
            } finally {
                await handle.close();
            }
            await rename(pending, file);
            return;
        } catch (error) {
            await unlink(pending);
            throw error;
        }
    }
    throw new IdentityStoreError("Developer identities are busy. Retry shortly.", 409);
}

function findIdentity(identities: readonly Identity[], id: string): Identity {
    const identity = identities.find((item) => item.id === id);
    if (identity == null) throw new IdentityStoreError("Developer identity not found.", 404);
    return identity;
}

export async function listIdentities(): Promise<IdentitySummary[]> {
    return (await load(await storePath())).map(({ id, name, description, scenario }) => ({
        id,
        name,
        description,
        scenario
    }));
}

export async function readIdentity(id: string): Promise<string> {
    return findIdentity(await load(await storePath()), id).phrase;
}

export async function saveIdentity(input: Omit<Identity, "id"> & { id?: string }): Promise<string> {
    const id = input.id ?? randomUUID();
    await update((current) => [...current, { ...input, id }]);
    return id;
}

export async function replaceScenario(
    scenario: string,
    identities: readonly Omit<Identity, "scenario">[]
): Promise<void> {
    await update((current) => [
        ...current.filter((item) => item.scenario !== scenario),
        ...identities.map((item) => ({ ...item, scenario }))
    ]);
}

export async function renameIdentity(
    id: string,
    name: string,
    description?: string
): Promise<void> {
    await update((current) => {
        const target = findIdentity(current, id);
        return current.map((item) => (item === target ? { ...item, name, description } : item));
    });
}

export async function forgetIdentity(id: string): Promise<void> {
    await update((current) => {
        const target = findIdentity(current, id);
        return current.filter((item) => item !== target);
    });
}
