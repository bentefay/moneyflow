import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import NewUserPage from "@/app/(onboarding)/new-user/page";
import UnlockPage from "@/app/(onboarding)/unlock/page";

const hooks = vi.hoisted(() => ({
    generateNew: vi.fn(),
    registerIdentity: vi.fn(),
    registerPasskey: vi.fn(),
    clear: vi.fn(),
    unlockWithPasskey: vi.fn(),
    replace: vi.fn(),
    status: "locked"
}));

vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => hooks }));
vi.mock("next/navigation", () => ({ useRouter: () => hooks }));
vi.mock("@/hooks", () => ({ useIsHydrated: () => true, useIdentity: () => hooks }));
vi.mock("@/hooks/use-passkey", () => ({
    usePasskey: () => ({ ...hooks, capability: "supported", isBusy: false })
}));
vi.mock("@/lib/trpc", () => ({
    trpc: { passkey: { revokeCredential: { useMutation: () => ({}) } } }
}));
vi.mock(import("@/lib/crypto/seed"), async (importOriginal) => ({
    ...(await importOriginal()),
    mnemonicToMasterSeed: async () => new Uint8Array(64)
}));
vi.mock("@/lib/crypto/identity", () => ({ storeIdentitySession: vi.fn() }));

vi.mock("@/components/features/identity", async () => ({
    AuroraBackground: ({ children }: { children: ReactNode }) => children,
    CredentialChoiceDivider: () => null,
    UnlockCircle: ({ passkeyOption }: { passkeyOption: ReactNode }) => passkeyOption,
    ...(await import("@/components/features/identity/PasskeyUnlockButton")),
    ...(await import("@/components/features/identity/SeedPhraseDisplay")),
    ...(await import("@/components/features/identity/SeedPhraseInput")),
    ...(await import("@/components/features/identity/PasskeyBackupPhrase"))
}));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    hooks.status = "locked";
});

const publicVector =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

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
    await act(async () => generation.resolve({ mnemonic: publicVector }));
    expect(hooks.registerIdentity).toHaveBeenCalledOnce();
    expect(create).toHaveAttribute("aria-busy", "true");
    expect(create).toBeDisabled();
    expect(generate).toBeDisabled();
    await act(async () => registration.resolve());
    expect(screen.getByTestId("passkey-backup-phrase")).toBeVisible();
    fireEvent.click(screen.getByTestId("passkey-phrase-confirm-checkbox"));
    fireEvent.click(screen.getByTestId("passkey-phrase-continue-button"));
    expect(assign).not.toHaveBeenCalled();
    const field = screen.getByTestId("recovery-phrase-credential");
    expect(field.closest("form")).toHaveAttribute("method", "dialog");
    expect(field).toHaveFocus();
    expect(field).toHaveValue("");
    expect(field).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getAllByTestId(/^seed-word-input-/)).toHaveLength(12);
    fireEvent.change(field, { target: { value: publicVector + " extra" } });
    fireEvent.blur(field);
    expect(screen.queryByText("Valid recovery phrase")).toBeNull();
    fireEvent.click(screen.getByTestId("verify-phrase-button"));
    expect(screen.getByRole("alert")).toBeVisible();
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("verify-phrase-back"));
    expect(screen.queryByText("about")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /reveal/i }));
    expect(screen.getByText("about")).toBeVisible();
    fireEvent.click(screen.getByTestId("passkey-phrase-confirm-checkbox"));
    fireEvent.click(screen.getByTestId("passkey-phrase-continue-button"));
    expect(screen.getByTestId("seed-word-input-11")).toHaveValue("");
    fireEvent.paste(screen.getByTestId("seed-word-input-0"), {
        clipboardData: { getData: () => publicVector }
    });
    expect(screen.getByTestId("recovery-phrase-credential")).toHaveValue(publicVector);
    fireEvent.click(screen.getByTestId("verify-phrase-button"));
    expect(hooks.generateNew).toHaveBeenCalledOnce();
    expect(hooks.registerPasskey).toHaveBeenCalledOnce();
    expect(hooks.registerIdentity).toHaveBeenCalledOnce();
    expect(hooks.replace).toHaveBeenCalledExactlyOnceWith("/settings");
    expect(assign).not.toHaveBeenCalled();
    expect(screen.queryByTestId("passkey-backup-phrase")).toBeNull();
    expect(screen.getByRole("status")).toBeVisible();
});

it("never mounts the unlock form during session restoration or its redirect", () => {
    hooks.status = "loading";
    const view = render(<UnlockPage />);
    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.queryByTestId("passkey-unlock-button")).toBeNull();
    expect(hooks.replace).not.toHaveBeenCalled();

    hooks.status = "unlocked";
    view.rerender(<UnlockPage />);
    expect(hooks.replace).toHaveBeenCalledWith("/transactions");
    expect(screen.getByRole("status")).toHaveTextContent("Opening your vault");
    expect(screen.queryByTestId("passkey-unlock-button")).toBeNull();
});

it("shows the form when the tab has no active session", () => {
    hooks.status = "loading";
    const view = render(<UnlockPage />);
    hooks.status = "locked";
    view.rerender(<UnlockPage />);
    expect(screen.getByTestId("passkey-unlock-button")).toBeEnabled();
    expect(hooks.replace).not.toHaveBeenCalled();
});

it("clears cached data after passkey unlock and navigates once without a reload", async () => {
    const unlock = Promise.withResolvers<void>();
    hooks.unlockWithPasskey.mockReturnValue(unlock.promise);
    const assign = trackNavigation();
    const view = render(<UnlockPage />);
    fireEvent.click(screen.getByTestId("passkey-unlock-button"));
    hooks.status = "unlocked";
    view.rerender(<UnlockPage />);
    expect(hooks.replace).not.toHaveBeenCalled();
    await act(async () => unlock.resolve());
    expect(hooks.clear).toHaveBeenCalledBefore(hooks.replace);
    expect(hooks.replace).toHaveBeenCalledExactlyOnceWith("/transactions");
    expect(assign).not.toHaveBeenCalled();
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

it("registers the original phrase-only identity once after an exact normalized match", async () => {
    const assign = trackNavigation();
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
    const identity = { mnemonic: publicVector };
    const registration = Promise.withResolvers<void>();
    hooks.generateNew.mockResolvedValue(identity);
    hooks.registerIdentity.mockReturnValue(registration.promise);
    render(<NewUserPage />);
    fireEvent.click(screen.getByTestId("generate-button"));
    await screen.findByTestId("confirm-checkbox");
    expect(screen.getByTestId("continue-button").closest("form")).toHaveAttribute(
        "method",
        "dialog"
    );
    expect(screen.getByTestId("continue-button")).toBeDisabled();
    fireEvent.click(screen.getByTestId("confirm-checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /reveal/i }));
    fireEvent.click(screen.getByTestId("continue-button"));
    fireEvent.click(screen.getByTestId("verify-phrase-back"));
    expect(screen.queryByText("about")).toBeNull();
    expect(screen.getByTestId("recovery-phrase-credential")).toHaveValue(publicVector);
    fireEvent.click(screen.getByTestId("confirm-checkbox"));
    fireEvent.click(screen.getByTestId("continue-button"));
    const field = screen.getByTestId("recovery-phrase-credential");
    const submit = screen.getByTestId("verify-phrase-button");
    for (const value of [
        publicVector.slice(0, -6),
        "legal winner thank year wave sausage worth useful legal winner thank yellow",
        publicVector.split(" ").reverse().join(" ")
    ]) {
        fireEvent.change(field, { target: { value } });
        expect(screen.queryByText("Valid recovery phrase")).toBeNull();
        fireEvent.click(submit);
        expect(screen.getByRole("alert")).toBeVisible();
        expect(hooks.registerIdentity).not.toHaveBeenCalled();
        expect(hooks.replace).not.toHaveBeenCalled();
        expect(assign).not.toHaveBeenCalled();
    }
    fireEvent.change(field, {
        target: { value: "  " + publicVector.toUpperCase().replaceAll(" ", "   ") + "  " }
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("seed-word-input-11")).toHaveValue("about");
    expect(screen.getByText("12 of 12 words entered")).toBeVisible();
    fireEvent.click(submit);
    expect(hooks.generateNew).toHaveBeenCalledOnce();
    expect(hooks.registerIdentity).toHaveBeenCalledExactlyOnceWith(identity);
    expect(field).toBeDisabled();
    expect(submit).toBeDisabled();
    expect(screen.getByTestId("seed-word-input-0")).toBeDisabled();
    expect(screen.getByTestId("verify-phrase-back")).toBeDisabled();
    expect(assign).not.toHaveBeenCalled();
    await act(async () => registration.resolve());
    expect(hooks.replace).toHaveBeenCalledExactlyOnceWith("/settings");
    expect(assign).not.toHaveBeenCalled();
});
