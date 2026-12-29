import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import NewUserPage from "@/app/(onboarding)/new-user/page";
import UnlockPage from "@/app/(onboarding)/unlock/page";

const hooks = vi.hoisted(() => ({
    generateNew: vi.fn(),
    registerIdentity: vi.fn(),
    registerPasskey: vi.fn(),
    unlockWithPasskey: vi.fn(),
    replace: vi.fn(),
    status: "locked"
}));

vi.mock("next/navigation", () => ({ useRouter: () => hooks }));
vi.mock("@/hooks", () => ({ useIsHydrated: () => true, useIdentity: () => hooks }));
vi.mock("@/hooks/use-passkey", () => ({
    usePasskey: () => ({ ...hooks, capability: "supported", isBusy: false })
}));
vi.mock("@/lib/trpc", () => ({
    trpc: { passkey: { revokeCredential: { useMutation: () => ({}) } } }
}));
vi.mock("@/lib/crypto/identity", () => ({ storeIdentitySession: vi.fn() }));
vi.mock("@/lib/crypto/seed", () => ({ mnemonicToMasterSeed: async () => new Uint8Array(64) }));
vi.mock("@/components/features/identity", async () => ({
    AuroraBackground: ({ children }: { children: ReactNode }) => children,
    CredentialChoiceDivider: () => null,
    UnlockCircle: ({ passkeyOption }: { passkeyOption: ReactNode }) => passkeyOption,
    ...(await import("@/components/features/identity/PasskeyUnlockButton")),
    ...(await import("@/components/features/identity/PasskeyBackupPhrase"))
}));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    hooks.status = "locked";
});

function trackNavigation() {
    const assign = vi.fn();
    vi.stubGlobal("window", Object.create(window, { location: { value: { assign } } }));
    return assign;
}

it("keeps both creation options disabled before and after the passkey ceremony", async () => {
    const assign = trackNavigation();
    const generation = Promise.withResolvers<{ mnemonic: string }>();
    const registration = Promise.withResolvers<void>();
    hooks.generateNew.mockReturnValue(generation.promise);
    hooks.registerPasskey.mockResolvedValue("credential");
    hooks.registerIdentity.mockReturnValue(registration.promise);
    render(<NewUserPage />);
    const create = screen.getByTestId("passkey-create-button");
    const generate = screen.getByTestId("generate-button");
    fireEvent.click(create);
    expect(create).toHaveAttribute("aria-busy", "true");
    expect(create).toBeDisabled();
    expect(generate).toBeDisabled();
    await act(async () => generation.resolve({ mnemonic: "test phrase" }));
    expect(hooks.registerIdentity).toHaveBeenCalledOnce();
    expect(create).toHaveAttribute("aria-busy", "true");
    expect(create).toBeDisabled();
    expect(generate).toBeDisabled();
    await act(async () => registration.resolve());
    expect(screen.getByTestId("passkey-backup-phrase")).toBeVisible();
    fireEvent.click(screen.getByTestId("passkey-phrase-confirm-checkbox"));
    fireEvent.click(screen.getByTestId("passkey-phrase-continue-button"));
    expect(assign).toHaveBeenCalledWith("/settings");
    expect(screen.queryByTestId("passkey-backup-phrase")).toBeNull();
    expect(screen.getByRole("status")).toBeVisible();
});

it("keeps passkey unlock busy until document navigation and suppresses client redirects", async () => {
    const unlock = Promise.withResolvers<void>();
    hooks.unlockWithPasskey.mockReturnValue(unlock.promise);
    const assign = trackNavigation();
    const view = render(<UnlockPage />);
    fireEvent.click(screen.getByTestId("passkey-unlock-button"));
    hooks.status = "unlocked";
    view.rerender(<UnlockPage />);
    expect(hooks.replace).not.toHaveBeenCalled();
    await act(async () => unlock.resolve());
    expect(assign).toHaveBeenCalledWith("/transactions");
    expect(screen.getByTestId("passkey-unlock-button")).toBeDisabled();
    expect(screen.getByTestId("passkey-unlock-button")).toHaveAttribute("aria-busy", "true");
});

it("allows retry when the passkey prompt is dismissed", async () => {
    const unlock = Promise.withResolvers<void>();
    hooks.unlockWithPasskey.mockReturnValue(unlock.promise);
    render(<UnlockPage />);
    const button = screen.getByTestId("passkey-unlock-button");
    fireEvent.click(button);
    expect(button).toBeDisabled();
    await act(async () => unlock.reject(new Error("Cancelled")));
    expect(button).toBeEnabled();
});
