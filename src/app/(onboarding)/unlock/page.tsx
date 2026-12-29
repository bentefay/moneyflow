"use client";

import { Loader2 } from "lucide-react";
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

export default function UnlockPage() {
    const router = useRouter();
    const { status, unlock, lock, error, clearError } = useIdentity();
    const { capability, error: passkeyError, unlockWithPasskey } = usePasskey();

    const [unlocking, setUnlocking] = useState<"phrase" | "passkey" | null>(null);
    const { phase, setPhase } = useUnlockTransition();

    // -------------------------------------------------------------------------
    // Redirect if already unlocked
    // -------------------------------------------------------------------------

    const restoringSession = status === "unlocked" && unlocking == null;
    useEffect(() => {
        // An in-flight unlock owns its navigation.
        if (restoringSession) {
            router.replace("/transactions");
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
            router.replace("/transactions");
        } catch {
            setPhase("closing");
            setUnlocking(null);
        }
    }, [lock, router, setPhase, unlockWithPasskey]);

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
