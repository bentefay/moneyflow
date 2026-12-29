/**
 * Unlock Page
 *
 * Unlock flow for returning users:
 * 1. Show aurora background with unlock circle
 * 2. User enters seed phrase
 * 3. Validate and derive keys
 * 4. Play unlock animation
 * 5. Redirect to dashboard
 */

"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
    AuroraBackground,
    PasskeyUnlockButton,
    UnlockAnimation,
    UnlockCircle
} from "@/components/features/identity";
import { useIdentity } from "@/hooks";
import { usePasskey } from "@/hooks/use-passkey";

// ============================================================================
// Component
// ============================================================================

export default function UnlockPage() {
    const router = useRouter();
    const { status, unlock, error, clearError } = useIdentity();
    const {
        capability,
        isBusy: isPasskeyBusy,
        error: passkeyError,
        unlockWithPasskey
    } = usePasskey();

    const [isUnlocking, setIsUnlocking] = useState(false);
    const [showAnimation, setShowAnimation] = useState(false);

    // -------------------------------------------------------------------------
    // Redirect if already unlocked
    // -------------------------------------------------------------------------

    useEffect(() => {
        if (status === "unlocked" && !showAnimation) {
            router.replace("/transactions");
        }
    }, [status, showAnimation, router]);

    // -------------------------------------------------------------------------
    // Handle unlock
    // -------------------------------------------------------------------------

    const handleUnlock = useCallback(
        async (phrase: string) => {
            setIsUnlocking(true);
            clearError();

            try {
                await unlock(phrase);
                // Start unlock animation
                setShowAnimation(true);
            } catch {
                // Error is handled by useIdentity hook
                setIsUnlocking(false);
            }
        },
        [unlock, clearError]
    );

    // -------------------------------------------------------------------------
    // Handle passkey unlock
    // -------------------------------------------------------------------------

    const handlePasskeyUnlock = useCallback(async () => {
        try {
            await unlockWithPasskey();
            // A passkey unlock installs the same identity a recovery phrase would, so the
            // destination is identical. A full navigation keeps React Query from serving another
            // identity's cached vault list.
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full document navigation is the point: client-side routing would keep the previous identity's in-memory state and React Query cache alive across an identity change.
            window.location.assign("/transactions");
        } catch {
            // Surfaced through the passkey hook's error state.
        }
    }, [unlockWithPasskey]);

    // -------------------------------------------------------------------------
    // Handle animation complete
    // -------------------------------------------------------------------------

    const handleAnimationComplete = useCallback(() => {
        router.push("/transactions");
    }, [router]);

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------

    return (
        <AuroraBackground
            intensity={showAnimation ? 1 : 0.6}
            variant={showAnimation ? "success" : "default"}
        >
            <div className="flex min-h-screen items-center justify-center px-4 py-16">
                {/* Unlock animation overlay - wraps the unlock circle when animating */}
                {showAnimation ? (
                    <UnlockAnimation
                        isUnlocking={showAnimation}
                        onComplete={handleAnimationComplete}
                        stageDurations={{
                            fading: 400,
                            expanding: 800,
                            revealing: 500
                        }}
                    >
                        <UnlockCircle
                            onUnlock={handleUnlock}
                            isUnlocking={isUnlocking && !showAnimation}
                            error={error}
                        />
                    </UnlockAnimation>
                ) : (
                    <UnlockCircle
                        onUnlock={handleUnlock}
                        isUnlocking={isUnlocking}
                        error={error}
                        passkeyOption={
                            <PasskeyUnlockButton
                                capability={capability}
                                isBusy={isPasskeyBusy}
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
