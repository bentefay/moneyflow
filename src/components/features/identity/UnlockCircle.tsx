/**
 * UnlockCircle Component
 *
 * Centered unlock panel.
 * Contains the seed phrase input, instructions, and unlock button.
 *
 * Features:
 * - Rounded container with glassmorphism effect
 * - Compact seed phrase input inside
 * - Clear unlock instructions
 * - Loading state during verification
 * - Error display for invalid phrases
 */

"use client";

import { Loader2, Lock, Unlock } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type ReactNode, lazy, Suspense, useCallback, useState } from "react";

import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { cn } from "@/lib/utils";

import { CredentialChoiceDivider } from "./CredentialChoiceDivider";
import { SeedPhraseInput } from "./SeedPhraseInput";

const DeveloperIdentities =
    process.env.NODE_ENV === "development"
        ? lazy(() =>
              import("./DeveloperIdentities").then(({ DeveloperIdentities }) => ({
                  default: DeveloperIdentities
              }))
          )
        : null;

// ============================================================================
// Types
// ============================================================================

export interface UnlockError {
    message: string;
    details?: string;
}

export interface UnlockCircleProps {
    /** Called when unlock is attempted with a valid phrase */
    onUnlock: (phrase: string) => Promise<void>;

    /** Whether unlock is currently in progress */
    isUnlocking?: boolean;

    /** Error to display */
    error?: UnlockError | null;

    /**
     * The passkey alternative, rendered above the phrase form with an OR separator between them.
     * Omitted entirely when there is no passkey branch to offer.
     */
    passkeyOption?: ReactNode;

    /** Additional className for the circle */
    className?: string;
}

// ============================================================================
// Component
// ============================================================================

export function UnlockCircle({
    onUnlock,
    isUnlocking = false,
    error = null,
    passkeyOption,
    className
}: UnlockCircleProps) {
    const [phrase, setPhrase] = useState("");
    const [isValid, setIsValid] = useState(false);

    // -------------------------------------------------------------------------
    // Handle phrase changes
    // -------------------------------------------------------------------------

    const handlePhraseChange = useCallback((newPhrase: string) => {
        setPhrase(newPhrase);
    }, []);

    const handlePhraseComplete = useCallback((validPhrase: string) => {
        setPhrase(validPhrase);
        setIsValid(true);
    }, []);

    // Reset validity when phrase changes to invalid
    const handleChange = useCallback(
        (newPhrase: string) => {
            handlePhraseChange(newPhrase);
            // Reset valid state when user modifies phrase
            setIsValid(false);
        },
        [handlePhraseChange]
    );

    // -------------------------------------------------------------------------
    // Handle unlock
    // -------------------------------------------------------------------------

    // Unlock runs from a real form submission so password managers treat this as a login and offer
    // to fill the saved recovery phrase.
    const handleUnlock = useCallback(
        async (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (!isValid || isUnlocking) return;
            await onUnlock(phrase);
        },
        [isValid, isUnlocking, onUnlock, phrase]
    );

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------

    const icon = (
        <span
            className={cn(
                "flex h-14 w-14 items-center justify-center rounded-full",
                "bg-primary/10 text-primary",
                "transition-all duration-300",
                isUnlocking && "animate-pulse"
            )}
        >
            {isUnlocking ? (
                <Loader2 className="h-8 w-8 animate-spin" />
            ) : isValid ? (
                <Unlock className="h-8 w-8" />
            ) : (
                <Lock className="h-8 w-8" />
            )}
        </span>
    );

    return (
        <div
            className={cn(
                // Let the panel grow with the phrase fields and any errors.
                "relative flex flex-col items-center justify-center",
                "w-full max-w-xl sm:min-h-[36rem]",
                // Glassmorphism effect
                "bg-background/90 rounded-[3rem] border border-white/10 backdrop-blur-xl sm:rounded-[8rem]",
                // Shadow for depth
                "shadow-2xl shadow-black/20",
                // Smooth transitions
                "transition-all duration-500",
                className
            )}
        >
            <div className="flex w-full max-w-md flex-col items-center gap-4 px-3 py-6 sm:px-8 sm:py-8">
                {DeveloperIdentities != null && !isUnlocking ? (
                    <Suspense fallback={icon}>
                        <DeveloperIdentities onUnlock={onUnlock}>{icon}</DeveloperIdentities>
                    </Suspense>
                ) : (
                    icon
                )}

                <h1 className="text-2xl font-semibold">Welcome back</h1>
                {/*
                 * The passkey branch sits outside the phrase form on purpose: nesting a button
                 * inside it would submit the credential form on click.
                 */}
                {passkeyOption && (
                    <>
                        <div className="w-full">{passkeyOption}</div>
                        <CredentialChoiceDivider />
                    </>
                )}

                {/* Inner content container - a real login form so managers offer to fill */}
                <form
                    method="post"
                    action="/unlock"
                    onSubmit={handleUnlock}
                    className="flex w-full flex-col items-center gap-4"
                >
                    <p className="text-center font-medium">Enter your recovery phrase</p>

                    {/* Error message */}
                    {error && (
                        <ErrorAlert
                            title="Unable to unlock"
                            message={error.message}
                            details={error.details}
                            className="w-full"
                        />
                    )}

                    {/* Seed phrase input */}
                    <div className="w-full">
                        <SeedPhraseInput
                            value={phrase}
                            onChange={handleChange}
                            onComplete={handlePhraseComplete}
                            layout="3x4"
                            disabled={isUnlocking}
                        />
                    </div>

                    {/* Unlock button */}
                    <Button
                        data-testid="unlock-button"
                        type="submit"
                        disabled={!isValid || isUnlocking}
                        size="lg"
                        className="w-full"
                    >
                        {isUnlocking ? (
                            <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Unlocking...
                            </>
                        ) : (
                            <>
                                <Unlock className="mr-2 h-4 w-4" />
                                Unlock Vault
                            </>
                        )}
                    </Button>
                </form>

                {/* New user link */}
                <p className="text-muted-foreground text-center text-sm">
                    Don&apos;t have an account?{" "}
                    <Link
                        href="/new-user"
                        className="text-primary font-medium underline-offset-4 hover:underline"
                    >
                        Create one
                    </Link>
                </p>
            </div>
        </div>
    );
}
