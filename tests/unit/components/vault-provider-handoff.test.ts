import { describe, expect, it, vi } from "vitest";

import { createVaultManagerSlot } from "@/components/providers/vault-provider";

function manager() {
    return {
        retryDurableEdits: vi.fn(async () => {}),
        disconnect: vi.fn(async () => {})
    };
}

describe("vault manager handoff", () => {
    it("retains memory-only edits after a failed handoff so lock can retry", async () => {
        const slot = createVaultManagerSlot<ReturnType<typeof manager>>();
        const previous = manager();
        previous.retryDurableEdits.mockRejectedValueOnce(new Error("storage unavailable"));
        slot.attach(previous);
        await expect(slot.release()).rejects.toThrow("storage unavailable");
        expect(slot.current()).toBe(previous);
        expect(previous.disconnect).not.toHaveBeenCalled();
        expect(() => slot.attach(manager())).toThrow();

        await slot.lock();
        expect(previous.retryDurableEdits).toHaveBeenCalledTimes(2);
        expect(previous.disconnect).toHaveBeenCalledOnce();
        expect(slot.current()).toBeNull();
        expect(slot.locking()).toBe(true);
    });

    it("shares the durability barrier when lock races rotation", async () => {
        const slot = createVaultManagerSlot<ReturnType<typeof manager>>();
        const previous = manager();
        const saved = Promise.withResolvers<void>();
        previous.retryDurableEdits.mockReturnValueOnce(saved.promise);
        slot.attach(previous);
        const rotating = slot.release();
        const locking = slot.lock();
        expect(previous.disconnect).not.toHaveBeenCalled();
        saved.resolve();
        await Promise.all([rotating, locking]);
        expect(previous.retryDurableEdits).toHaveBeenCalledOnce();
        expect(previous.disconnect).toHaveBeenCalledOnce();
        expect(() => slot.attach(manager())).toThrow();
    });

    it("permits a replacement only after successful disconnect", async () => {
        const slot = createVaultManagerSlot<ReturnType<typeof manager>>();
        slot.attach(manager());
        await slot.release();
        const replacement = manager();
        slot.attach(replacement);
        expect(slot.current()).toBe(replacement);
    });
});
