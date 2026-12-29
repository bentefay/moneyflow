/** Full identity keys live only in this document. Only scoped temporary keys may cross a reload. */
import { z } from "zod";

import { openSession, savedId, sealSession } from "./device-session";

export const SESSION_KEY = "moneyflow_session";
export const preferenceKey = (hash: string) => "moneyflow_remember:" + hash;
export const LOCK_KEY = "moneyflow_lock";

const keys = z.object({
    publicKey: z.string().min(1),
    secretKey: z.string().min(1),
    encPublicKey: z.string().min(1),
    encSecretKey: z.string().min(1),
    pubkeyHash: z.string().min(1)
});

const delegated = keys
    .extend({
        delegationId: z.uuid(),
        vaultId: z.uuid(),
        keyVersion: z.number().int().positive(),
        expiresAt: z.union([z.iso.datetime({ offset: true }), z.literal("infinity")]),
        durationHours: z.literal([0, 12, 24, 168, 720]),
        pubkeyHash: z.string().regex(/^[a-f0-9]{64}$/),
        publicKey: z.base64().length(44),
        secretKey: z.base64().length(88),
        encPublicKey: z.base64().length(44),
        encSecretKey: z.base64().length(44)
    })
    .strict();

export type DelegatedSession = z.infer<typeof delegated>;
export type SessionData = (z.infer<typeof keys> & { delegationId?: never }) | DelegatedSession;

// This state must never be populated during server rendering.
let identity: SessionData | null = null;
let temporary: DelegatedSession | null = null;
let unlockedAt = 0;

export type RememberDuration = "off" | DelegatedSession["durationHours"];

export function rememberDuration(hash: string): RememberDuration {
    try {
        const value = localStorage.getItem(preferenceKey(hash));
        for (const duration of [0, 12, 24, 168, 720] as const) {
            if (value === String(duration)) return duration;
        }
    } catch {
        // Persistence is opt-in and requires storage.
    }
    return "off";
}

export function remembers(hash: string) {
    return rememberDuration(hash) !== "off";
}

export function isUnexpired(expiresAt: string) {
    return expiresAt === "infinity" || Date.parse(expiresAt) > Date.now();
}

// Reissuing a vault-scoped grant must not extend the original unlock.
export function unlockDeadline(hours: RememberDuration) {
    return hours === "off" || hours === 0 ? Infinity : unlockedAt + hours * 3600000;
}

export function fullUnlockExpired(hash: string) {
    const duration = rememberDuration(hash);
    return (
        Date.now() >= unlockDeadline(duration) ||
        (temporary?.durationHours === duration && !isUnexpired(temporary.expiresAt))
    );
}

export const inactivityOptions = [
    { minutes: 0, label: "Off" },
    { minutes: 5, label: "5 minutes" },
    { minutes: 15, label: "15 minutes" },
    { minutes: 60, label: "1 hour" },
    { minutes: 720, label: "12 hours" },
    { minutes: 1440, label: "1 day" },
    { minutes: 4320, label: "3 days" },
    { minutes: 10080, label: "7 days" },
    { minutes: 21600, label: "15 days" }
] as const;

export const idleKey = (hash: string) => "moneyflow_idle:" + hash;
const lastActiveKey = "moneyflow_last_activity";

export function idleMinutes(hash: string) {
    try {
        const value = Number(localStorage.getItem(idleKey(hash)));
        return inactivityOptions.find((option) => option.minutes === value)?.minutes ?? 0;
    } catch {
        return 0;
    }
}

export function recordActivity() {
    try {
        localStorage.setItem(lastActiveKey, String(Date.now()));
    } catch {
        // A missing timestamp cannot resume an idle-locked session.
    }
}

export function idleExpired(hash: string, lastActivity: number) {
    const idle = idleMinutes(hash);
    if (!idle) return false;
    try {
        const saved = remembers(hash) ? localStorage.getItem(lastActiveKey) : null;
        const last = saved === null ? lastActivity : Number(saved);
        return !Number.isFinite(last) || last > Date.now() || Date.now() - last >= idle * 60000;
    } catch {
        return true;
    }
}

let generation: string | null = null;
let locking = false;
let revision = 0;

function currentGeneration() {
    try {
        return localStorage.getItem(LOCK_KEY);
    } catch {
        return null;
    }
}

export function missedLock() {
    return generation !== currentGeneration();
}

export function savedSessionMatches(id: string) {
    try {
        const raw = localStorage.getItem(SESSION_KEY);
        return raw !== null && savedId(raw) === id;
    } catch {
        return false;
    }
}

export function beginLock(allTabs: boolean) {
    locking = true;
    removeSavedSession(allTabs);
    if (allTabs) {
        try {
            localStorage.setItem(LOCK_KEY, crypto.randomUUID());
        } catch {
            // This tab still locks if storage is unavailable.
        }
    }
}

async function persist(grant: DelegatedSession, changePreference: boolean) {
    const operation = ++revision;
    const preference = rememberDuration(grant.pubkeyHash);
    const deadline = unlockDeadline(grant.durationHours);
    const saved =
        deadline < Date.parse(grant.expiresAt)
            ? { ...grant, expiresAt: new Date(deadline).toISOString() }
            : grant;
    const sealed = await sealSession(JSON.stringify(saved), grant.delegationId, generation ?? "");
    if (
        locking ||
        missedLock() ||
        operation !== revision ||
        temporary !== grant ||
        rememberDuration(grant.pubkeyHash) !== preference ||
        !isUnexpired(grant.expiresAt)
    )
        throw new Error("Unlock again");
    const key = preferenceKey(grant.pubkeyHash);
    if (changePreference) localStorage.setItem(key, String(grant.durationHours));
    if (rememberDuration(grant.pubkeyHash) !== grant.durationHours)
        throw new Error("Preference changed");
    try {
        localStorage.setItem(lastActiveKey, String(Date.now()));
        localStorage.setItem(SESSION_KEY, sealed);
    } catch (error) {
        if (changePreference) localStorage.removeItem(key);
        throw error;
    }
}

function discardTabKeys() {
    try {
        sessionStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem(lastActiveKey);
        sessionStorage.removeItem("moneyflow_session_generation");
    } catch {
        // Tab storage is never required.
    }
}

export function storeSession(data: SessionData): void {
    if (typeof window === "undefined") return;
    clearSession();
    generation = currentGeneration();
    locking = false;
    unlockedAt = Date.now();
    identity = data;
}

export function getSession(): SessionData | null {
    if (typeof window === "undefined") return null;
    if (!identity) discardTabKeys();
    if (identity?.delegationId && !isUnexpired(identity.expiresAt)) {
        clearSession();
        return null;
    }
    return identity;
}

// A restore can overlap navigation, a lock in another tab or a new full unlock.
export async function restoreSession(): Promise<SessionData | null> {
    if (getSession() || locking || typeof window === "undefined") return getSession();
    const operation = revision;
    const expected = currentGeneration();
    let raw: string | null = null;
    try {
        raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        const grant = delegated.parse(await openSession(raw, expected ?? ""));
        if (
            identity ||
            locking ||
            operation !== revision ||
            expected !== currentGeneration() ||
            raw !== localStorage.getItem(SESSION_KEY)
        )
            return getSession();
        if (
            grant.delegationId !== savedId(raw) ||
            !isUnexpired(grant.expiresAt) ||
            (grant.expiresAt === "infinity") !== (grant.durationHours === 0) ||
            rememberDuration(grant.pubkeyHash) !== grant.durationHours ||
            idleExpired(grant.pubkeyHash, 0)
        ) {
            removeSavedSession();
            if (isUnexpired(grant.expiresAt))
                void import("./delegation").then(({ revokeGrant }) => revokeGrant(grant));
            return null;
        }
        generation = expected;
        identity = grant;
        return identity;
    } catch {
        try {
            if (raw && localStorage.getItem(SESSION_KEY) === raw) removeSavedSession();
        } catch {
            // Fail closed when storage is unavailable.
        }
        return null;
    }
}

export function hasSession(): boolean {
    return getSession() !== null;
}

export function currentDelegation(): DelegatedSession | null {
    const session = getSession();
    if (session?.delegationId) return session;
    return temporary && isUnexpired(temporary.expiresAt) ? temporary : null;
}

export async function installDelegation(
    owner: SessionData,
    grant: DelegatedSession
): Promise<boolean> {
    if (
        locking ||
        missedLock() ||
        getSession() !== owner ||
        owner.delegationId ||
        grant.pubkeyHash !== owner.pubkeyHash ||
        grant.publicKey === owner.publicKey ||
        grant.encPublicKey === owner.encPublicKey ||
        !isUnexpired(grant.expiresAt) ||
        (grant.durationHours === 0) !== (grant.expiresAt === "infinity") ||
        !delegated.safeParse(grant).success
    )
        return false;
    temporary = grant;
    if (rememberDuration(owner.pubkeyHash) === grant.durationHours) {
        try {
            await persist(grant, false);
        } catch {
            if (temporary === grant) temporary = null;
            return false;
        }
    }
    return true;
}

export async function setRemember(duration: RememberDuration): Promise<void> {
    const session = getSession();
    if (!session) throw new Error("Unlock first");
    if (duration === "off") {
        removeSavedSession();
        localStorage.removeItem(preferenceKey(session.pubkeyHash));
        return;
    }
    if (
        !temporary ||
        session.delegationId ||
        temporary.durationHours !== duration ||
        !isUnexpired(temporary.expiresAt)
    )
        throw new Error("Unlock again to remember this vault");
    await persist(temporary, true);
}

export function forgetDelegation(): void {
    removeSavedSession();
    temporary = null;
}

export function removeSavedSession(force = false) {
    revision++;
    discardTabKeys();
    try {
        // A stale tab finishing its lock must not erase a newer session.
        if (
            !force &&
            ((identity?.delegationId && !savedSessionMatches(identity.delegationId)) ||
                (identity && missedLock()))
        )
            return;
        localStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(lastActiveKey);
    } catch {
        // Memory-only browsing still works.
    }
}

export function clearSession(): void {
    forgetDelegation();
    identity = null;
}

/**
 * Gets the pubkeyHash from the current session.
 * Useful for identifying the current user.
 *
 * @returns pubkeyHash if session exists, null otherwise
 */
export function getSessionPubkeyHash(): string | null {
    const session = getSession();
    return session?.pubkeyHash ?? null;
}

/**
 * Gets the secret signing key from the current session.
 * ⚠️ Handle with care - this is secret material.
 *
 * @returns Base64-encoded secret key if session exists, null otherwise
 */
export function getSessionSecretKey(): string | null {
    const session = getSession();
    return session?.secretKey ?? null;
}

/**
 * Gets the encryption public key from the current session.
 *
 * @returns Base64-encoded encryption public key if session exists, null otherwise
 */
export function getSessionEncPublicKey(): string | null {
    const session = getSession();
    return session?.encPublicKey ?? null;
}

/**
 * Gets the encryption secret key from the current session.
 * ⚠️ Handle with care - this is secret material.
 *
 * @returns Base64-encoded encryption secret key if session exists, null otherwise
 */
export function getSessionEncSecretKey(): string | null {
    const session = getSession();
    return session?.encSecretKey ?? null;
}
