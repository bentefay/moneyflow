import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSessionLock } from "@/hooks/use-session-lock";
import {
    clearSession,
    idleKey,
    LOCK_KEY,
    preferenceKey,
    SESSION_KEY,
    storeSession
} from "@/lib/crypto/session";

const lockSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/crypto/delegation", () => ({ lockSession }));

const hash = "a".repeat(64);
beforeEach(() => {
    vi.useFakeTimers();
    storeSession({
        pubkeyHash: hash,
        secretKey: "synthetic",
        encPublicKey: "public",
        publicKey: "public",
        encSecretKey: "synthetic"
    });
});
afterEach(() => {
    clearSession();
    localStorage.clear();
    vi.useRealTimers();
    vi.clearAllMocks();
});
describe("vault locking", () => {
    it.each([5, 15, 60])(
        "locks after %i idle minutes and resets with activity",
        async (minutes) => {
            localStorage.setItem(idleKey(hash), String(minutes));
            const disconnect = vi.fn(() => new Promise<void>(() => {}));
            const { result } = renderHook(() => useSessionLock(disconnect));
            await act(async () => {
                vi.advanceTimersByTime(minutes * 60000 - 1000);
                window.dispatchEvent(new Event("pointerdown"));
                vi.advanceTimersByTime(1000);
            });
            expect(result.current.locking).toBe(false);
            await act(async () => vi.advanceTimersByTime(minutes * 60000));
            expect(result.current.locking).toBe(true);
            expect(disconnect).toHaveBeenCalledOnce();
        }
    );
    it.each([720, 1440, 4320, 10080, 21600])(
        "checks %i idle minutes before accepting activity on wake",
        async (minutes) => {
            localStorage.setItem(idleKey(hash), String(minutes));
            const disconnect = vi.fn(() => new Promise<void>(() => {}));
            const { result } = renderHook(() => useSessionLock(disconnect));
            vi.setSystemTime(Date.now() + minutes * 60000 - 1);
            act(() => {
                window.dispatchEvent(new Event("keydown"));
            });
            expect(result.current.locking).toBe(false);
            vi.setSystemTime(Date.now() + minutes * 60000);
            act(() => {
                window.dispatchEvent(new Event("pointerdown"));
            });
            expect(result.current.locking).toBe(true);
            expect(disconnect).toHaveBeenCalledOnce();
        }
    );
    it.each([12, 24, 168, 720])(
        "locks a fully unlocked tab after %i hours despite activity and remount",
        async (hours) => {
            localStorage.setItem(preferenceKey(hash), String(hours));
            localStorage.setItem(SESSION_KEY, "synthetic");
            const disconnect = vi.fn(() => new Promise<void>(() => {}));
            const first = renderHook(() => useSessionLock(disconnect));
            vi.setSystemTime(Date.now() + hours * 3600000 - 1000);
            act(() => {
                window.dispatchEvent(new Event("keydown"));
            });
            expect(first.result.current.locking).toBe(false);
            first.unmount();
            const { result } = renderHook(() => useSessionLock(disconnect));
            await act(async () => vi.advanceTimersByTime(1000));
            expect(result.current.locking).toBe(true);
            expect(localStorage.getItem(SESSION_KEY)).toBeNull();
            expect(disconnect).toHaveBeenCalledOnce();
        }
    );
    it.each(["off", "0"])("does not impose a fixed deadline with %s", (value) => {
        localStorage.setItem(preferenceKey(hash), value);
        const { result } = renderHook(() => useSessionLock(vi.fn()));
        vi.setSystemTime(Date.now() + 31 * 86400000);
        act(() => {
            document.dispatchEvent(new Event("visibilitychange"));
        });
        expect(result.current.locking).toBe(false);
    });
    it("has no idle lock by default and reacts to lock in another tab", async () => {
        const disconnect = vi.fn(() => new Promise<void>(() => {}));
        const { result } = renderHook(() => useSessionLock(disconnect));
        await act(async () => vi.advanceTimersByTime(61 * 60000));
        expect(result.current.locking).toBe(false);
        await act(async () => {
            window.dispatchEvent(
                new StorageEvent("storage", { key: LOCK_KEY, newValue: "generation" })
            );
        });
        expect(result.current.locking).toBe(true);
    });
    it("retains unsaved edits behind the screen and retries on reconnect", async () => {
        const disconnect = vi.fn().mockRejectedValue(new Error("Storage unavailable"));
        const { result } = renderHook(() => useSessionLock(disconnect));
        await act(() => result.current.lock(true));
        expect(result.current.locking).toBe(true);
        expect(result.current.failed).toBe(true);
        const generation = localStorage.getItem(LOCK_KEY);
        expect(generation).toBeTruthy();
        expect(lockSession).not.toHaveBeenCalled();
        await act(async () => {
            window.dispatchEvent(new Event("online"));
        });
        expect(disconnect).toHaveBeenCalledTimes(2);
        expect(localStorage.getItem(LOCK_KEY)).toBe(generation);
        expect(lockSession).not.toHaveBeenCalled();
    });
});
