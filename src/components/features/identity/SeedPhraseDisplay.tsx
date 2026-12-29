/**
 * SeedPhraseDisplay Component
 *
 * Displays a 12-word BIP39 seed phrase in a secure, copy-friendly format.
 * Used during new user onboarding to show the generated recovery phrase.
 *
 * Features:
 * - 3x4 or 4x3 grid layout (configurable)
 * - Numbered words for easy verification
 * - One canonical credential field so password managers offer to save the phrase
 * - Copy to clipboard button
 * - Warning message about securing the phrase
 * - Reveal/hide toggle for privacy
 */

"use client";

import { AlertTriangle, Check, Copy, Eye, EyeOff } from "lucide-react";
import { useCallback, useState } from "react";

import { Button } from "@/components/ui/button";
import { useTransientFlag } from "@/components/ui/use-transient-flag";
import { cn } from "@/lib/utils";

import { RecoveryPhraseCredentialFields } from "./RecoveryPhraseCredentialFields";

// ============================================================================
// Types
// ============================================================================

/** How long the "Copied!" affordance stays visible. */
const COPIED_FEEDBACK_MS = 2000;

export interface SeedPhraseDisplayProps {
    /** The 12-word mnemonic phrase */
    mnemonic: string;

    /** Whether to initially show or hide the words */
    initiallyRevealed?: boolean;

    /** Grid layout: 3 columns x 4 rows or 4 columns x 3 rows */
    layout?: "3x4" | "4x3";

    /** Additional className for the container */
    className?: string;

    /** Whether to show the copy button */
    showCopyButton?: boolean;

    /** Whether to show the reveal/hide toggle */
    showRevealToggle?: boolean;

    /** Whether to show the security warning */
    showWarning?: boolean;
}

// ============================================================================
// Component
// ============================================================================

export function SeedPhraseDisplay({
    mnemonic,
    initiallyRevealed = true,
    layout = "3x4",
    className,
    showCopyButton = true,
    showRevealToggle = true,
    showWarning = true
}: SeedPhraseDisplayProps) {
    const [isRevealed, setIsRevealed] = useState(initiallyRevealed);
    const { isActive: isCopied, activate: markCopied } = useTransientFlag(COPIED_FEEDBACK_MS);

    const words = mnemonic.trim().split(/\s+/);

    // -------------------------------------------------------------------------
    // Copy to clipboard
    // -------------------------------------------------------------------------

    const handleCopy = useCallback(async () => {
        try {
            await navigator.clipboard.writeText(mnemonic);
            markCopied();
        } catch (err) {
            console.error("Failed to copy:", err);
        }
    }, [markCopied, mnemonic]);

    // -------------------------------------------------------------------------
    // Toggle reveal
    // -------------------------------------------------------------------------

    const toggleReveal = useCallback(() => {
        setIsRevealed((prev) => !prev);
    }, []);

    // -------------------------------------------------------------------------
    // Grid layout classes
    // -------------------------------------------------------------------------

    const gridClasses = layout === "3x4" ? "grid-cols-3" : "grid-cols-4";

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------

    const copyToClipboardButton = showCopyButton && (
        <Button
            type="button"
            data-testid="copy-button"
            variant="outline"
            size="sm"
            onClick={handleCopy}
            className="gap-2"
        >
            {isCopied ? (
                <>
                    <Check className="h-4 w-4" />
                    Copied!
                </>
            ) : (
                <>
                    <Copy className="h-4 w-4" />
                    Copy to clipboard
                </>
            )}
        </Button>
    );

    return (
        <div className={cn("relative space-y-4", className)}>
            {/*
             * One canonical credential so a manager offers to save the generated phrase. It is
             * writable because a readonly password field is dropped from Chromium's password-form
             * parse, but any write is ignored: the generated phrase is the only source of truth.
             */}
            <RecoveryPhraseCredentialFields
                value={mnemonic}
                autoComplete="new-password"
                label="Recovery phrase"
                onValueChange={() => {}}
            />

            {/* Seed phrase grid */}
            <div className="relative">
                <div
                    className={cn(
                        "bg-muted/50 grid gap-2 rounded-lg border p-4",
                        gridClasses,
                        !isRevealed && "select-none"
                    )}
                >
                    {words.map((word, index) => (
                        <div
                            key={index}
                            data-testid="seed-phrase-word"
                            className={cn(
                                "bg-background flex items-center gap-2 rounded-md border px-3 py-2",
                                "transition-all duration-200"
                            )}
                        >
                            <span className="text-muted-foreground w-5 text-xs font-medium">
                                {index + 1}.
                            </span>
                            <span className={cn("font-mono text-sm", !isRevealed && "blur-xs")}>
                                {isRevealed ? word : "•••••"}
                            </span>
                        </div>
                    ))}
                </div>
            </div>

            {/* Action buttons */}
            <div className="flex items-center justify-between">
                {!isRevealed ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={toggleReveal}
                        className="gap-2"
                    >
                        <Eye className="h-4 w-4" />
                        Click to reveal
                    </Button>
                ) : (
                    showRevealToggle &&
                    isRevealed && (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={toggleReveal}
                            className="gap-2"
                        >
                            <EyeOff className="h-4 w-4" />
                            Hide words
                        </Button>
                    )
                )}
                {!showRevealToggle && <div />}

                {copyToClipboardButton}
            </div>

            {/* Security warning */}
            {showWarning && (
                <div className="flex items-start gap-3 rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4 text-sm text-yellow-800 dark:text-yellow-300">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    <div className="space-y-1 text-left">
                        <p className="font-medium">Keep these words private</p>
                        <p className="text-yellow-800 dark:text-yellow-300">
                            Anyone with these words can unlock your vault. Never share them.
                            MoneyTag cannot recover your phrase for you.
                        </p>
                    </div>
                </div>
            )}
        </div>
    );
}
