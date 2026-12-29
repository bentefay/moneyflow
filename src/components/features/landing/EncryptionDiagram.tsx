"use client";

import {
    ArrowRight,
    Fingerprint,
    KeyRound,
    Laptop,
    Link2,
    LockKeyhole,
    MailOpen,
    Server,
    Smartphone,
    Vault
} from "lucide-react";
import { useId, useState } from "react";

import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { cn } from "@/lib/utils";

function Mention({ name, possessive }: { name: "Alex" | "Sam"; possessive?: boolean }) {
    return (
        <span
            className={cn(
                "rounded-md px-1 py-px font-sans font-semibold whitespace-nowrap",
                name === "Alex"
                    ? "bg-violet-400/20 text-violet-200"
                    : "bg-cyan-400/15 text-cyan-200"
            )}
        >
            {name}
            {possessive && "’s"}
        </span>
    );
}

const journeys = [
    {
        label: "Sync",
        title: "Follow a grocery payment",
        steps: [
            {
                icon: Laptop,
                person: "Alex",
                location: "Encrypt the edit",
                data: "Fresh Market · $120",
                description: (
                    <>
                        <Mention name="Alex" /> adds the Groceries tag. The browser encrypts the
                        change with the shared vault key using <strong>XSalsa20-Poly1305</strong>,
                        then signs the sync request with <Mention name="Alex" possessive /> private
                        signing key.
                    </>
                )
            },
            {
                icon: Server,
                person: null,
                location: "Verify and store",
                data: "Encrypted change",
                description: (
                    <>
                        MoneyTag checks the <strong>Ed25519</strong> signature against{" "}
                        <Mention name="Alex" possessive /> public key. The server stores encrypted
                        changes and snapshots. It can’t read the payment amount or the tag.
                    </>
                )
            },
            {
                icon: Smartphone,
                person: "Sam",
                location: "Download and decrypt",
                data: "Fresh Market · $120",
                description: (
                    <>
                        When <Mention name="Sam" /> unlocks the vault, the browser derives a private
                        key from <Mention name="Sam" possessive /> identity seed. That key unlocks
                        the encrypted copy of the <strong>vault key</strong>. The browser downloads{" "}
                        <Mention name="Alex" possessive /> edit and uses the vault key to decrypt
                        it.
                    </>
                )
            }
        ]
    },
    {
        label: "Live",
        title: "See who’s editing a transaction",
        steps: [
            {
                icon: Laptop,
                person: "Alex",
                location: "Start editing",
                data: "Editing Fresh Market",
                description: (
                    <>
                        <Mention name="Alex" /> selects the grocery row. The browser uses{" "}
                        <strong>HKDF-SHA256</strong> to derive a separate key for live activity from
                        the vault key.
                    </>
                )
            },
            {
                icon: Server,
                person: null,
                location: "Relay the signal",
                data: "Encrypted signal",
                description: (
                    <>
                        <Mention name="Alex" possessive /> browser encrypts the row indicator with{" "}
                        <strong>XChaCha20-Poly1305</strong>. MoneyTag relays the encrypted signal to
                        other members without saving a transaction change.
                    </>
                )
            },
            {
                icon: Smartphone,
                person: "Sam",
                location: "Show the indicator",
                data: (
                    <>
                        <Mention name="Alex" /> is editing
                    </>
                ),
                description: (
                    <>
                        <Mention name="Sam" possessive /> browser derives the same activity key from
                        the shared vault key. It verifies and decrypts the signal, then shows{" "}
                        <Mention name="Alex" possessive /> name beside the row.
                    </>
                )
            }
        ]
    },
    {
        label: "Unlock",
        title: (
            <>
                How <Mention name="Sam" /> opens the vault
            </>
        ),
        steps: [
            {
                icon: Fingerprint,
                person: "Sam",
                location: "Approve the passkey",
                data: "Passkey secret",
                description: (
                    <>
                        <Mention name="Sam" /> approves the passkey prompt. The browser uses{" "}
                        <strong>HKDF-SHA256</strong> to turn the <strong>WebAuthn PRF</strong>{" "}
                        secret into a key that can decrypt <Mention name="Sam" possessive />{" "}
                        identity seed.
                    </>
                )
            },
            {
                icon: KeyRound,
                person: "Sam",
                location: "Restore the identity",
                data: "Identity seed",
                description: (
                    <>
                        <Mention name="Sam" possessive /> browser decrypts the seed backup from the
                        server using <strong>XSalsa20-Poly1305</strong>. If <Mention name="Sam" />{" "}
                        loses the passkey, <strong>PBKDF2</strong> recreates the same seed from 12{" "}
                        <strong>BIP-39</strong> recovery words.
                    </>
                )
            },
            {
                icon: Vault,
                person: "Sam",
                location: "Open the vault",
                data: "Shared vault key",
                description: (
                    <>
                        From the seed, <Mention name="Sam" possessive /> browser derives separate
                        signing and encryption keys. The private encryption key opens{" "}
                        <Mention name="Sam" possessive /> copy of the <strong>vault key</strong>,
                        which decrypts transactions and new edits.
                    </>
                )
            }
        ]
    },
    {
        label: "Share",
        title: "Invite someone without sharing your phrase",
        steps: [
            {
                icon: LockKeyhole,
                person: "Alex",
                location: "Create an invite",
                data: "Protected vault key",
                description: (
                    <>
                        <Mention name="Alex" possessive /> browser creates a temporary key pair for
                        the invite. It uses <strong>X25519</strong> and{" "}
                        <strong>XSalsa20-Poly1305</strong> to encrypt a copy of the vault key for
                        that invitation.
                    </>
                )
            },
            {
                icon: Link2,
                person: null,
                location: "Send the link privately",
                data: "One-time link",
                description: (
                    <>
                        <Mention name="Alex" /> sends the link directly to <Mention name="Sam" />.
                        It carries the secret needed to open the invitation. Anyone with the link
                        could redeem it first.
                    </>
                )
            },
            {
                icon: MailOpen,
                person: "Sam",
                location: "Accept the invite",
                data: (
                    <>
                        <Mention name="Sam" possessive /> own copy
                    </>
                ),
                description: (
                    <>
                        <Mention name="Sam" possessive /> browser uses the invitation secret to
                        decrypt the same vault key <Mention name="Alex" /> uses. It protects a copy
                        with <Mention name="Sam" possessive /> own keys. Both recovery phrases stay
                        private.
                    </>
                )
            }
        ]
    }
] as const;

export function EncryptionDiagram() {
    const hydrated = useIsHydrated();
    const titleId = useId();
    const [journey, setJourney] = useState<(typeof journeys)[number]>(journeys[0]);

    return (
        <figure
            aria-labelledby={titleId}
            className="relative isolate mx-auto mt-10 max-w-5xl scroll-mt-16 overflow-hidden rounded-3xl bg-slate-950 px-4 py-6 text-white shadow-xl sm:p-8 lg:p-10"
        >
            <div
                aria-hidden="true"
                className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_left,#4c1d9560,transparent_60%),radial-gradient(ellipse_at_bottom_right,#0e749055,transparent_65%)]"
            />
            <figcaption className="flex flex-col-reverse items-center justify-between gap-5 lg:flex-row">
                <span
                    id={titleId}
                    className="text-center text-xl font-semibold text-balance lg:text-left"
                >
                    {journey.title}
                </span>
                <div
                    role="group"
                    aria-label="Explore vault protection"
                    className="grid w-full max-w-sm shrink-0 grid-cols-4 rounded-full border border-white/15 bg-slate-950/60 p-1"
                >
                    {journeys.map((item) => (
                        <button
                            key={item.label}
                            type="button"
                            disabled={!hydrated}
                            aria-pressed={journey === item}
                            onClick={() => setJourney(item)}
                            className="min-h-11 cursor-pointer scroll-mt-24 rounded-full text-sm font-semibold text-slate-300 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 aria-pressed:bg-white aria-pressed:text-slate-950"
                        >
                            {item.label}
                        </button>
                    ))}
                </div>
            </figcaption>
            <ol
                aria-live="polite"
                aria-atomic="true"
                className="mt-7 grid gap-y-7 md:grid-cols-3 md:gap-x-5"
            >
                {journey.steps.map((step, index) => (
                    <li
                        key={step.location}
                        className="relative flex min-w-0 gap-3 md:flex-col md:items-center md:text-center"
                    >
                        {index < journey.steps.length - 1 && (
                            <div
                                aria-hidden="true"
                                className="absolute top-12 -bottom-7 left-6 -z-10 flex items-center justify-center border-l border-dashed border-cyan-300/50 md:top-8 md:bottom-auto md:left-1/2 md:w-[calc(100%+1.25rem)] md:border-t md:border-l-0"
                            >
                                <ArrowRight className="absolute bottom-1 size-5 rotate-90 rounded-full bg-slate-950 text-cyan-300 md:bottom-auto md:rotate-0" />
                            </div>
                        )}
                        <div
                            className={cn(
                                "relative grid size-12 shrink-0 place-items-center rounded-2xl border shadow-lg md:size-16",
                                step.person === "Alex"
                                    ? "border-violet-400/60 bg-violet-950 text-violet-200 shadow-violet-500/20"
                                    : step.person === null
                                      ? "border-slate-500 bg-slate-900 text-slate-100"
                                      : "border-cyan-400/60 bg-cyan-950 text-cyan-200 shadow-cyan-500/20"
                            )}
                        >
                            <step.icon
                                aria-hidden="true"
                                className="size-6 md:size-8"
                                strokeWidth={1.5}
                            />
                            {step.person && (
                                <span
                                    aria-hidden="true"
                                    className={cn(
                                        "absolute -right-1 -bottom-2 rounded-full px-2 py-0.5 text-xs font-bold ring-2 ring-slate-950 md:-right-3",
                                        step.person === "Alex"
                                            ? "bg-violet-300 text-violet-950"
                                            : "bg-cyan-300 text-cyan-950"
                                    )}
                                >
                                    {step.person}
                                </span>
                            )}
                        </div>
                        <div className="min-w-0 wrap-anywhere">
                            <h3 className="font-semibold md:mt-1">
                                {step.person && <span className="sr-only">{step.person}. </span>}
                                {step.location}
                            </h3>
                            <p className="mt-2 inline-block max-w-full rounded-md border border-white/10 bg-white/5 px-2 py-1 font-mono text-xs text-cyan-200">
                                {step.data}
                            </p>
                            <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-pretty text-slate-300 md:max-w-64 [&_strong]:font-semibold [&_strong]:whitespace-nowrap [&_strong]:text-violet-200">
                                {step.description}
                            </p>
                        </div>
                    </li>
                ))}
            </ol>
        </figure>
    );
}
