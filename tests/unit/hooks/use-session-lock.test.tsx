import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSessionLock } from "@/hooks/use-session-lock";
import { clearSession, idleKey, LOCK_KEY, storeSession } from "@/lib/crypto/session";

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
