"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { lockSession } from "@/lib/crypto/delegation";
import {
    beginLock,
    missedLock,
    getSession,
    fullUnlockExpired,
    idleExpired,
    isUnexpired,
    savedSessionMatches,
    LOCK_KEY,
    SESSION_KEY,
    recordActivity,
    remembers,
    forgetDelegation
} from "@/lib/crypto/session";

export const LOCK_EVENT = "moneyflow:lock";

export function useSessionLock(disconnect: () => Promise<void>) {
    const pending = useRef(false);
    const allTabsRequested = useRef(false);
    const disconnectRef = useRef(disconnect);
    useEffect(() => {
        disconnectRef.current = disconnect;
    }, [disconnect]);
    const [locking, setLocking] = useState(false);
    const [failed, setFailed] = useState(false);
    const lock = useCallback(async (allTabs: boolean) => {
        if (allTabs && !allTabsRequested.current) {
            allTabsRequested.current = true;
            beginLock(true);
        }
        if (pending.current) return;
        pending.current = true;
        setLocking(true);
        setFailed(false);
        if (!allTabsRequested.current) beginLock(false);
        try {
            await disconnectRef.current();
            await lockSession();
            // Drop React caches, editor state and JS references without touching encrypted IndexedDB.
            if (allTabsRequested.current)
                window.location.replace(new URL("/unlock", window.location.origin));
            else window.location.reload();
        } catch {
            pending.current = false;
            setFailed(true);
        }
    }, []);

    useEffect(() => {
        if (!failed) return;
        const retry = () => void lock(false);
        const timer = window.setTimeout(retry, 5000);
        window.addEventListener("online", retry);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("online", retry);
        };
    }, [failed, lock]);

    useEffect(() => {
        const session = getSession();
        if (!session) return;
        const hash = session.pubkeyHash;
        let lastActivity = Date.now();
        let lastSaved = 0;
        const check = () => {
            if (
                !missedLock() &&
                (idleExpired(hash, lastActivity) ||
                    (!session.delegationId && fullUnlockExpired(hash)))
            ) {
                void lock(true);
                return false;
            }
            if (
                missedLock() ||
                (session.delegationId &&
                    (!isUnexpired(session.expiresAt) || !savedSessionMatches(session.delegationId)))
            ) {
                void lock(false);
                return false;
            }
            return true;
        };
        const activity = () => {
            if (pending.current || locking) return;
            if (!check()) return;
            lastActivity = Date.now();
            if (lastActivity - lastSaved >= 1000 && remembers(hash)) {
                recordActivity();
                lastSaved = lastActivity;
            }
        };
        const storage = (event: StorageEvent) => {
            if (event.key === LOCK_KEY) void lock(false);
            if (event.key === SESSION_KEY || event.key === null) {
                if (session.delegationId) check();
                else if (!remembers(hash)) forgetDelegation();
            }
        };
        const localLock = () => void lock(false);
        const timer = window.setInterval(() => {
            if (!pending.current && !locking) check();
        }, 1000);
        const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"];
        for (const event of events) window.addEventListener(event, activity, { passive: true });
        window.addEventListener("storage", storage);
        window.addEventListener(LOCK_EVENT, localLock);
        window.addEventListener("focus", check);
        window.addEventListener("pageshow", check);
        document.addEventListener("visibilitychange", check);
        return () => {
            window.clearInterval(timer);
            for (const event of events) window.removeEventListener(event, activity);
            window.removeEventListener("storage", storage);
            window.removeEventListener(LOCK_EVENT, localLock);
            window.removeEventListener("focus", check);
            window.removeEventListener("pageshow", check);
            document.removeEventListener("visibilitychange", check);
        };
    }, [lock, locking]);
    return { lock, locking, failed };
}
