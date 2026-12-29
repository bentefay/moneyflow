/** Full identity keys live only in this document. Only scoped temporary keys may cross a reload. */
import { z } from "zod";

const SESSION_KEY = "moneyflow_session";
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
        expiresAt: z.iso.datetime({ offset: true }),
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

export function remembers(hash: string): boolean {
    try {
        return localStorage.getItem(preferenceKey(hash)) === "yes";
    } catch {
        return false;
    }
}

export const idleKey = (hash: string) => "moneyflow_idle:" + hash;
const lastActiveKey = "moneyflow_last_activity";
const lockGeneration = "moneyflow_session_generation";

export function idleMinutes(hash: string) {
    try {
        const value = Number(localStorage.getItem(idleKey(hash)));
        return [5, 15, 60].includes(value) ? value : 0;
    } catch {
        return 0;
    }
}

export function recordActivity() {
    try {
        sessionStorage.setItem(lastActiveKey, String(Date.now()));
    } catch {
        /* Memory-only */
    }
}

let generation: string | null = null;
let locking = false;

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

export function beginLock(allTabs: boolean) {
    locking = true;
    removeSavedSession();
    if (allTabs) {
        try {
            localStorage.setItem(LOCK_KEY, crypto.randomUUID());
        } catch {
            // This tab still locks if storage is unavailable.
        }
    }
}

function persist(grant: DelegatedSession) {
    if (locking || missedLock()) throw new Error("Unlock again");
    recordActivity();
    sessionStorage.setItem(lockGeneration, generation ?? "");
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(grant));
}

function canRestore(grant: DelegatedSession) {
    const idle = idleMinutes(grant.pubkeyHash);
    const lastActive = Number(sessionStorage.getItem(lastActiveKey));
    return (
        remembers(grant.pubkeyHash) &&
        Date.parse(grant.expiresAt) > Date.now() &&
        sessionStorage.getItem(lockGeneration) === (localStorage.getItem(LOCK_KEY) ?? "") &&
        (!idle || (lastActive <= Date.now() && Date.now() - lastActive < idle * 60000))
    );
}

export function storeSession(data: SessionData): void {
    if (typeof window === "undefined") return;
    clearSession();
    generation = currentGeneration();
    locking = false;
    identity = data;
}

export function getSession(): SessionData | null {
    if (typeof window === "undefined") return null;
    if (identity) {
        if (!identity.delegationId || Date.parse(identity.expiresAt) > Date.now()) return identity;
        clearSession();
        return null;
    }
    try {
        const stored = sessionStorage.getItem(SESSION_KEY);
        if (!stored) return null;
        const result = delegated.safeParse(JSON.parse(stored));
        if (result.success && canRestore(result.data)) {
            generation = sessionStorage.getItem(lockGeneration) || null;
            locking = false;
            identity = result.data;
            return identity;
        }
    } catch {
        // Unavailable storage or malformed state must never restore authority.
    }
    clearSession();
    return null;
}

export function hasSession(): boolean {
    return getSession() !== null;
}

export function currentDelegation(): DelegatedSession | null {
    const session = getSession();
    if (session?.delegationId) return session;
    return temporary && Date.parse(temporary.expiresAt) > Date.now() ? temporary : null;
}

export function installDelegation(owner: SessionData, grant: DelegatedSession): boolean {
    if (
        locking ||
        missedLock() ||
        getSession() !== owner ||
        owner.delegationId ||
        grant.pubkeyHash !== owner.pubkeyHash ||
        grant.publicKey === owner.publicKey ||
        grant.encPublicKey === owner.encPublicKey ||
        Date.parse(grant.expiresAt) <= Date.now() ||
        !delegated.safeParse(grant).success
    )
        return false;
    temporary = grant;
    if (remembers(owner.pubkeyHash)) {
        try {
            persist(grant);
        } catch {
            removeSavedSession();
        }
    }
    return true;
}

export function setRemember(enabled: boolean): void {
    const session = getSession();
    if (!session) throw new Error("Unlock first");
    const key = preferenceKey(session.pubkeyHash);
    if (!enabled) {
        removeSavedSession();
        localStorage.removeItem(key);
        return;
    }
    if (!temporary || session.delegationId || Date.parse(temporary.expiresAt) <= Date.now())
        throw new Error("Unlock again to remember this vault");
    localStorage.setItem(key, "yes");
    try {
        persist(temporary);
    } catch (error) {
        localStorage.removeItem(key);
        throw error;
    }
}

export function forgetDelegation(): void {
    temporary = null;
    removeSavedSession();
}

export function removeSavedSession() {
    try {
        sessionStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem(lastActiveKey);
        sessionStorage.removeItem(lockGeneration);
    } catch {
        /* Storage may be disabled. */
    }
}

export function clearSession(): void {
    identity = null;
    forgetDelegation();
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
