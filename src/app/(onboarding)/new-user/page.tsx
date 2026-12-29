/**
 * Both signup paths verify the saved recovery phrase before opening settings.
 * Passkey registration precedes backup. Phrase-only registration follows verification.
 */

"use client";

import { AlertTriangle, ArrowRight, CheckCircle2, KeyRound, Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useRef, useState } from "react";

import {
    AuroraBackground,
    CredentialChoiceDivider,
    PasskeyBackupPhrase,
    SeedPhraseDisplay,
    SeedPhraseInput
} from "@/components/features/identity";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Label } from "@/components/ui/label";
import { useIdentity } from "@/hooks";
import { usePasskey } from "@/hooks/use-passkey";
import { type NewIdentity, storeIdentitySession } from "@/lib/crypto/identity";
import { zeroize } from "@/lib/crypto/passkeyWrap";
import { mnemonicToMasterSeed, normalizeMnemonic } from "@/lib/crypto/seed";
import { clearSession } from "@/lib/crypto/session";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

// ============================================================================
// Types
// ============================================================================

type Step =
    | "intro"
    | "generate"
    | "verify-phrase"
    | "passkey-phrase"
    | "verify-passkey"
    | "complete";

// ============================================================================
// Component
// ============================================================================

export default function NewUserPage() {
    const router = useRouter();
    const { generateNew, registerIdentity, error } = useIdentity();
    const {
        capability,
        isBusy: isPasskeyBusy,
        error: passkeyError,
        registerPasskey
    } = usePasskey();
    const revokeCredentialMutation = trpc.passkey.revokeCredential.useMutation();

    const [step, setStep] = useState<Step>("intro");
    const [mnemonic, setMnemonic] = useState<string | null>(null);
    const [isConfirmed, setIsConfirmed] = useState(false);
    const [creating, setCreating] = useState<"phrase" | "passkey" | null>(null);
    const [isRegistering, setIsRegistering] = useState(false);

    // Store the generated identity so we can register it later
    const pendingIdentity = useRef<NewIdentity | null>(null);

    // -------------------------------------------------------------------------
    // Generate seed phrase (no server call yet)
    // -------------------------------------------------------------------------

    const handleGenerate = useCallback(async () => {
        setCreating("phrase");
        try {
            const identity = await generateNew();
            pendingIdentity.current = identity;
            setMnemonic(identity.mnemonic);
            setStep("generate");
        } catch {
            // Error is handled by useIdentity hook
        } finally {
            setCreating(null);
        }
    }, [generateNew]);

    // -------------------------------------------------------------------------
    // Create with a passkey
    // -------------------------------------------------------------------------

    // A passkey-created account still has a full-entropy recovery phrase behind it: the passkey
    // wraps that same master secret rather than replacing it.
    //
    // Ordering here is load-bearing. The ceremony can fail - dismissed, timed out, or an
    // authenticator that cannot do PRF - and every server write is permanent, so nothing may be
    // registered until the credential exists. The session install that the protected registration
    // procedures require is the one exception, and it is client-only and reversible.
    const handleCreateWithPasskey = useCallback(async () => {
        // The ceremony covers only part of creation. Keep both options locked through cleanup.
        setCreating("passkey");
        let masterSecret: Uint8Array | null = null;
        let credentialId: string | null = null;
        let attempted: NewIdentity | null = null;

        try {
            attempted = await generateNew();

            // Signs the passkey ceremony requests. No server state yet - `clearSession()` below
            // undoes this completely if anything fails.
            storeIdentitySession(attempted);
            masterSecret = await mnemonicToMasterSeed(attempted.mnemonic);

            credentialId = await registerPasskey(masterSecret, "This device");

            // First irreversible commit, and only now that an unlock factor demonstrably exists.
            await registerIdentity(attempted);

            setMnemonic(attempted.mnemonic);
            setStep("passkey-phrase");
        } catch {
            // The credential is the only residue worth undoing. Revoking it is a signed request,
            // and a failing `registerIdentity` tears the session down on its way out, so the
            // identity is re-installed for the attempt. Best effort: even if the revoke fails no
            // user data is at risk, because no vault was ever created.
            if (credentialId && attempted) {
                storeIdentitySession(attempted);
                await revokeCredentialMutation.mutateAsync({ credentialId }).catch(() => undefined);
            }
            clearSession();
            // Errors surface through the useIdentity and usePasskey hooks.
        } finally {
            if (masterSecret) zeroize(masterSecret);
            setCreating(null);
        }
    }, [generateNew, registerIdentity, registerPasskey, revokeCredentialMutation]);

    // The phrase is held only for this step and never persisted; navigating away discards it.
    const handlePasskeyPhraseAcknowledged = useCallback(() => {
        setMnemonic(null);
        router.replace("/settings");
    }, [router]);

    // -------------------------------------------------------------------------
    // Complete registration (only after user consents)
    // -------------------------------------------------------------------------

    // Submitting the credential form is what lets a password manager recognise the generated
    // phrase as a credential worth saving, so registration runs from the submit event.
    const handleComplete = useCallback(
        async (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (!pendingIdentity.current || !isConfirmed || isRegistering) return;

            setIsRegistering(true);
            try {
                await registerIdentity(pendingIdentity.current);
                setStep("complete");
                router.replace("/settings");
            } catch {
                // Keep the same pending identity for a retry. The hook supplies the error.
                setIsRegistering(false);
                return;
            }
        },
        [registerIdentity, isConfirmed, isRegistering, router]
    );

    // -------------------------------------------------------------------------
    // Render step content
    // -------------------------------------------------------------------------

    const renderContent = () => {
        switch (step) {
            case "intro":
                return (
                    <div className="flex flex-col items-center gap-8 text-center">
                        {/* Icon */}
                        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-linear-to-bl from-cyan-500 to-teal-500 shadow-lg shadow-cyan-500/20">
                            <Sparkles className="h-10 w-10 text-violet-50" />
                        </div>

                        {/* Title */}
                        <div>
                            <h1 className="text-3xl font-bold">Get Started</h1>
                            <p className="text-muted-foreground mt-2 max-w-md">
                                Choose how you&apos;ll unlock your vault. Either way you hold the
                                only key - there&apos;s no password reset.
                            </p>
                        </div>

                        {/* Info cards */}
                        <div className="grid w-full max-w-lg gap-4">
                            <div className="bg-card flex items-start gap-3 rounded-lg border p-4 text-left">
                                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-500" />
                                <div>
                                    <p className="font-medium">Your data is private and secure</p>
                                    <p className="text-muted-foreground text-sm">
                                        All data is encrypted on your device so not even we can see
                                        it.
                                    </p>
                                </div>
                            </div>
                            <div className="bg-card flex items-start gap-3 rounded-lg border p-4 text-left">
                                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-yellow-500" />
                                <div>
                                    <p className="font-medium">
                                        You must save your recovery phrase
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        You&apos;ll need it to unlock your account on new devices or
                                        after closing your browser.
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Error message */}
                        {error && (
                            <ErrorAlert
                                title="Unable to create identity"
                                message={error.message}
                                details={error.details}
                                className="w-full max-w-lg"
                            />
                        )}

                        {/* Two ways in, presented as equals */}
                        <div className="flex w-full max-w-lg flex-col items-center gap-6">
                            {capability === "supported" && (
                                <>
                                    <div className="flex w-full flex-col items-center gap-3">
                                        {passkeyError && (
                                            <div data-testid="passkey-error" className="w-full">
                                                <ErrorAlert
                                                    title="Passkey setup failed"
                                                    message={passkeyError.message}
                                                />
                                            </div>
                                        )}
                                        <Button
                                            data-testid="passkey-create-button"
                                            size="lg"
                                            onClick={handleCreateWithPasskey}
                                            disabled={creating != null}
                                            aria-busy={creating === "passkey"}
                                            className="w-full gap-2"
                                        >
                                            {creating === "passkey" ? (
                                                <>
                                                    <Loader2 className="h-4 w-4 animate-spin" />
                                                    {isPasskeyBusy
                                                        ? "Waiting for passkey..."
                                                        : "Creating account..."}
                                                </>
                                            ) : (
                                                <>
                                                    <KeyRound className="h-4 w-4" />
                                                    Create with a passkey
                                                </>
                                            )}
                                        </Button>
                                        <p
                                            data-testid="passkey-loss-warning"
                                            className="text-muted-foreground text-center text-sm"
                                        >
                                            If you lose access to your passkey and haven&apos;t
                                            saved your recovery phrase, your data cannot be
                                            recovered by anyone, including us.
                                        </p>
                                    </div>

                                    <CredentialChoiceDivider />
                                </>
                            )}

                            <Button
                                data-testid="generate-button"
                                size="lg"
                                variant={capability === "supported" ? "outline" : "default"}
                                onClick={handleGenerate}
                                disabled={creating != null}
                                className="w-full gap-2"
                            >
                                {creating === "phrase" ? (
                                    <>
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                        Generating...
                                    </>
                                ) : (
                                    <>
                                        Generate Recovery Phrase
                                        <ArrowRight className="h-4 w-4" />
                                    </>
                                )}
                            </Button>
                        </div>

                        {/* Back link */}
                        <p className="text-muted-foreground text-sm">
                            Already have an account?{" "}
                            <Link
                                href="/unlock"
                                className="text-primary font-medium underline-offset-4 hover:underline"
                            >
                                Unlock it
                            </Link>
                        </p>
                    </div>
                );

            case "generate":
                return (
                    /*
                     * A real credential form: the generated phrase, a stable account identifier and
                     * a submit control in one place. Password managers use form submission as the
                     * signal to offer to save. Both forms use dialog so even a native submit
                     * bypassing React cannot send the words over the network.
                     */
                    <form
                        method="dialog"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (!isConfirmed) return;
                            setIsConfirmed(false);
                            setStep("verify-phrase");
                        }}
                        className="flex flex-col items-center gap-6"
                    >
                        {/* Title */}
                        <div className="text-center">
                            <h1 className="text-2xl font-bold">Your Recovery Phrase</h1>
                            <p className="text-muted-foreground mt-1">
                                Save the 12 words below somewhere safe. We recommend a password
                                manager.
                            </p>
                        </div>

                        {/* Seed phrase display */}
                        {mnemonic && (
                            <div className="w-full">
                                <SeedPhraseDisplay
                                    mnemonic={mnemonic}
                                    initiallyRevealed={false}
                                    layout="3x4"
                                    showCopyButton={true}
                                    showRevealToggle={true}
                                    showWarning={true}
                                />
                            </div>
                        )}

                        {/* Confirmation checkbox */}
                        <div className="bg-card flex items-start gap-3 rounded-lg border p-4">
                            <Checkbox
                                id="confirm"
                                data-testid="confirm-checkbox"
                                checked={isConfirmed}
                                onCheckedChange={(checked) => setIsConfirmed(checked === true)}
                            />
                            <Label htmlFor="confirm" className="cursor-pointer text-sm">
                                I have saved my recovery phrase and understand that losing it means
                                losing access to my account.
                            </Label>
                        </div>

                        <Button
                            data-testid="continue-button"
                            type="submit"
                            size="lg"
                            disabled={!isConfirmed}
                            className="gap-2"
                        >
                            Continue
                            <ArrowRight className="h-4 w-4" />
                        </Button>
                    </form>
                );

            case "passkey-phrase":
                return mnemonic ? (
                    <PasskeyBackupPhrase
                        mnemonic={mnemonic}
                        onContinue={() => setStep("verify-passkey")}
                    />
                ) : null;

            case "verify-passkey":
            case "verify-phrase":
                return mnemonic ? (
                    <VerifyRecoveryPhrase
                        mnemonic={mnemonic}
                        busy={isRegistering}
                        onBack={() =>
                            setStep(step === "verify-passkey" ? "passkey-phrase" : "generate")
                        }
                        onVerified={handleVerified}
                    >
                        {error && (
                            <ErrorAlert
                                title="Unable to create account"
                                message={error.message}
                                details={error.details}
                            />
                        )}
                    </VerifyRecoveryPhrase>
                ) : null;

            case "complete":
                return (
                    <div className="flex flex-col items-center gap-6 text-center">
                        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-green-500/10">
                            <CheckCircle2 className="h-10 w-10 text-green-500" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-bold">You&apos;re all set!</h1>
                            <p role="status" className="text-muted-foreground mt-1">
                                Opening your vault…
                            </p>
                        </div>
                        <Loader2 className="text-muted-foreground h-6 w-6 animate-spin" />
                    </div>
                );

            default:
                return null;
        }
    };

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------

    return (
        <AuroraBackground intensity={0.5} variant="default">
            <div className="flex min-h-screen items-center justify-center p-4">
                <div
                    className={cn(
                        "bg-background/90 w-full max-w-2xl rounded-2xl border p-8 shadow-xl backdrop-blur-sm",
                        "transition-all duration-300"
                    )}
                >
                    {renderContent()}
                </div>
            </div>
        </AuroraBackground>
    );
}

interface VerifyRecoveryPhraseProps {
    mnemonic: string;
    busy: boolean;
    onBack: () => void;
    onVerified: () => Promise<void>;
    children: React.ReactNode;
}

function VerifyRecoveryPhrase({
    mnemonic,
    busy,
    onBack,
    onVerified,
    children
}: VerifyRecoveryPhraseProps) {
    const [mismatch, setMismatch] = useState(false);
    const matchesSavedPhrase = useCallback(
        (phrase: string) => normalizeMnemonic(phrase) === normalizeMnemonic(mnemonic),
        [mnemonic]
    );

    function verify(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        // Read the whole field, including any extra words or silent password manager fill.
        const field = event.currentTarget.elements.namedItem("recovery-phrase");
        if (!(field instanceof HTMLInputElement) || !matchesSavedPhrase(field.value)) {
            setMismatch(true);
            if (field instanceof HTMLInputElement) field.focus();
            return;
        }
        void onVerified();
    }

    return (
        <form method="dialog" onSubmit={verify} className="flex flex-col items-center gap-6">
            <div className="text-center">
                <h1 className="text-2xl font-bold">Confirm your recovery phrase</h1>
                <p className="text-muted-foreground mt-2">
                    Enter all 12 words in order from your saved copy.
                </p>
            </div>
            <SeedPhraseInput
                className="w-full"
                layout="3x4"
                validatePhrase={matchesSavedPhrase}
                disabled={busy}
                onChange={() => setMismatch(false)}
            />
            {mismatch && (
                <p role="alert" className="text-destructive text-sm">
                    The recovery phrase doesn’t match. Check all 12 words and their order.
                </p>
            )}
            {children}
            <div className="flex gap-3">
                <Button
                    data-testid="verify-phrase-back"
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={onBack}
                >
                    Back
                </Button>
                <Button
                    data-testid="verify-phrase-button"
                    type="submit"
                    disabled={busy}
                    aria-busy={busy}
                >
                    {busy ? (
                        <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Creating Account...
                        </>
                    ) : (
                        "Continue"
                    )}
                </Button>
            </div>
        </form>
    );
}
