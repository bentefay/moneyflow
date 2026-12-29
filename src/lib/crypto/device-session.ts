import { type DBSchema, openDB } from "idb";
import { z } from "zod";

interface DeviceKeys extends DBSchema {
    keys: { key: string; value: CryptoKey };
}

// A localStorage export alone must not contain usable signing or encryption keys.
// Same-origin code can still ask the browser to use this key.
async function deviceKey() {
    const db = await openDB<DeviceKeys>("moneyflow-device-keys", 1, {
        upgrade(database) {
            database.createObjectStore("keys");
        }
    });
    try {
        const existing = await db.get("keys", "session");
        if (existing) return existing;
        const candidate = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
            "encrypt",
            "decrypt"
        ]);
        // Serialize first use by concurrent tabs.
        const transaction = db.transaction("keys", "readwrite");
        const key = await transaction.store.get("session");
        if (!key) await transaction.store.add(candidate, "session");
        await transaction.done;
        return key ?? candidate;
    } finally {
        db.close();
    }
}

const envelope = z
    .object({
        iv: z.base64(),
        ciphertext: z.base64(),
        generation: z.string(),
        delegationId: z.uuid()
    })
    .strict();

export function savedId(raw: string) {
    return envelope.parse(JSON.parse(raw)).delegationId;
}

function decode(value: string) {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

export async function sealSession(value: string, delegationId: string, generation: string) {
    const key = await deviceKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = new TextEncoder().encode(value);
    try {
        const encrypted = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(generation) },
            key,
            bytes
        );
        return JSON.stringify({
            generation,
            delegationId,
            iv: btoa(String.fromCharCode(...iv)),
            ciphertext: btoa(String.fromCharCode(...new Uint8Array(encrypted)))
        });
    } finally {
        bytes.fill(0);
    }
}

export async function openSession(raw: string, generation: string): Promise<unknown> {
    const stored = envelope.parse(JSON.parse(raw));
    if (stored.generation !== generation) throw new Error("Session locked");
    const bytes = new Uint8Array(
        await crypto.subtle.decrypt(
            {
                name: "AES-GCM",
                iv: decode(stored.iv),
                additionalData: new TextEncoder().encode(generation)
            },
            await deviceKey(),
            decode(stored.ciphertext)
        )
    );
    try {
        return JSON.parse(new TextDecoder().decode(bytes));
    } finally {
        bytes.fill(0);
    }
}
