"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
    AuroraBackground,
    PasskeyUnlockButton,
    UnlockCircle
} from "@/components/features/identity";
import { useUnlockTransition } from "@/components/providers/unlock-transition";
import { useIdentity } from "@/hooks";
import { usePasskey } from "@/hooks/use-passkey";

// ============================================================================
// Component
// ============================================================================

function unlockDestination() {
    const fallback = "/transactions";
    const path = new URLSearchParams(window.location.search).get("returnTo");
    if (!path || !/^\/(?![/\\])/.test(path)) return fallback;
    const destination = new URL(path, window.location.origin);
    if (
        destination.origin !== window.location.origin ||
        destination.pathname.startsWith("//") ||
        destination.pathname === "/unlock"
    )
        return fallback;
    const fragment = destination.pathname.startsWith("/invite/") ? window.location.hash : "";
    return destination.pathname + destination.search + fragment;
}

export default function UnlockPage() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const { status, unlock, error, clearError } = useIdentity();
    const {
        capability,
        isBusy: isPasskeyBusy,
        error: passkeyError,
        unlockWithPasskey
    } = usePasskey();

    const [unlocking, setUnlocking] = useState<"phrase" | "passkey" | null>(null);
    const { phase, setPhase } = useUnlockTransition();

    // -------------------------------------------------------------------------
    // Redirect if already unlocked
    // -------------------------------------------------------------------------

    const restoringSession = status === "unlocked" && unlocking == null;
    useEffect(() => {
        if (status === "unlocked" && !showAnimation) {
            router.replace(unlockDestination());
        }
    }, [restoringSession, router]);

    const handleUnlock = useCallback(
        async (phrase: string) => {
            setUnlocking("phrase");
            setPhase("pending");
            clearError();
            try {
                await unlock(phrase);
                router.replace("/transactions");
            } catch {
                setPhase("closing");
                setUnlocking(null);
            }
        },
        [clearError, router, setPhase, unlock]
    );

    const handlePasskeyUnlock = useCallback(async () => {
        setUnlocking("passkey");
        setPhase("pending");
        try {
            // Discard the previous session, active vault and React Query cache before
            // the passkey installs a different identity. Keep WebAuthn in the click task.
            lock();
            await unlockWithPasskey();
            queryClient.clear();
            router.replace(unlockDestination());
        } catch {
            setPhase("closing");
            setUnlocking(null);
        }
    }, [unlockWithPasskey, queryClient, router]);

    // -------------------------------------------------------------------------
    // Handle animation complete
    // -------------------------------------------------------------------------

    const handleAnimationComplete = useCallback(() => {
        router.replace(unlockDestination());
    }, [router]);

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------

    return (
        <AuroraBackground stars intensity={0.6}>
            <div className="flex min-h-screen items-center justify-center px-4 py-16">
                {status === "loading" || restoringSession ? (
                    <div role="status" className="flex items-center gap-3 text-white">
                        <Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" />
                        {restoringSession ? "Opening your vault…" : "Checking your session…"}
                    </div>
                ) : (
                    <UnlockCircle
                        onUnlock={handleUnlock}
                        isUnlocking={unlocking != null}
                        error={
                            error ??
                            (phase === "vault-error"
                                ? { message: "Couldn’t load your vault. Please try again." }
                                : null)
                        }
                        passkeyOption={
                            <PasskeyUnlockButton
                                capability={capability}
                                isBusy={unlocking === "passkey"}
                                disabled={unlocking === "phrase"}
                                error={passkeyError}
                                onUnlock={handlePasskeyUnlock}
                            />
                        }
                    />
                )}
            </div>
        </AuroraBackground>
    );
}
