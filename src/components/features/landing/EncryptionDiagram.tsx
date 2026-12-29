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
    ShieldCheck,
    Smartphone,
    Vault
} from "lucide-react";
import { useId, useState } from "react";

import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { cn } from "@/lib/utils";

const journeys = [
    {
        label: "Sync",
        title: "Follow a grocery payment",
        steps: [
            {
                icon: Laptop,
                location: "Alex’s browser",
                data: "Fresh Market · $120",
                description:
                    "Alex tags the payment as groceries. The browser encrypts the change with a key unique to this vault."
            },
            {
                icon: Server,
                location: "MoneyTag server",
                data: "Encrypted change",
                description:
                    "The server checks Alex’s signed request and stores the encrypted change. It can’t read the tag or amount."
            },
            {
                icon: Smartphone,
                location: "Sam’s browser",
                data: "Fresh Market · $120",
                description:
                    "Sam’s browser decrypts the change with the shared vault key. Sam sees the payment and its new tag."
            }
        ],
        detail: "XSalsa20-Poly1305 encrypts changes and snapshots. The server checks Ed25519 signatures to verify who sent a request."
    },
    {
        label: "Live",
        title: "See who’s editing a transaction",
        steps: [
            {
                icon: Laptop,
                location: "Alex’s browser",
                data: "Editing Fresh Market",
                description:
                    "Alex starts editing the grocery split. The browser encrypts a signal identifying the active row."
            },
            {
                icon: Server,
                location: "Real-time channel",
                data: "Encrypted signal",
                description:
                    "The channel carries the signal to other members. This is separate from saving a change to the transaction."
            },
            {
                icon: Smartphone,
                location: "Sam’s browser",
                data: "Alex is editing",
                description:
                    "Sam’s browser decrypts the signal and shows Alex’s indicator on the grocery row."
            }
        ],
        detail: "HKDF-SHA256 derives a separate key for live activity from the vault key. XChaCha20-Poly1305 encrypts and authenticates each signal."
    },
    {
        label: "Unlock",
        title: "How a passkey opens your vault",
        steps: [
            {
                icon: Fingerprint,
                location: "Your passkey",
                data: "Local approval",
                description:
                    "You approve the unlock. A supported passkey gives your browser a secret that stays on your device."
            },
            {
                icon: KeyRound,
                location: "Your browser",
                data: "Identity keys",
                description:
                    "Your browser decrypts a copy of your identity seed from the server. It derives separate keys for signing and encryption."
            },
            {
                icon: Vault,
                location: "Your vault",
                data: "Vault key",
                description:
                    "Your browser uses your private key to unlock your copy of the vault key. It can now read the transactions."
            }
        ],
        detail: "HKDF-SHA256 turns the WebAuthn PRF output into a key. XSalsa20-Poly1305 encrypts the seed. Your 12 BIP-39 words can restore it using PBKDF2."
    },
    {
        label: "Share",
        title: "Invite someone without sharing your phrase",
        steps: [
            {
                icon: LockKeyhole,
                location: "Alex’s browser",
                data: "Protected vault key",
                description:
                    "Alex creates an invite. The browser encrypts a copy of the vault key for this invitation."
            },
            {
                icon: Link2,
                location: "One-time link",
                data: "Private invitation",
                description:
                    "The link carries a secret needed to open the invitation. Alex sends it directly to Sam and keeps it private."
            },
            {
                icon: MailOpen,
                location: "Sam’s browser",
                data: "Sam’s own access",
                description:
                    "Sam accepts the invite. The browser opens the vault key and encrypts a copy for Sam’s own identity."
            }
        ],
        detail: "X25519 key exchange and XSalsa20-Poly1305 protect the vault key. Members keep separate identities and recovery phrases."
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
                        className="relative flex gap-3 md:flex-col md:items-center md:text-center"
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
                                "grid size-12 shrink-0 place-items-center rounded-2xl border shadow-lg md:size-16",
                                index === 0
                                    ? "border-violet-400/60 bg-violet-950 text-violet-200 shadow-violet-500/20"
                                    : index === 1
                                      ? "border-slate-500 bg-slate-900 text-slate-100"
                                      : "border-cyan-400/60 bg-cyan-950 text-cyan-200 shadow-cyan-500/20"
                            )}
                        >
                            <step.icon
                                aria-hidden="true"
                                className="size-6 md:size-8"
                                strokeWidth={1.5}
                            />
                        </div>
                        <div>
                            <h3 className="font-semibold">{step.location}</h3>
                            <p className="mt-2 inline-block rounded-md border border-white/10 bg-white/5 px-2 py-1 font-mono text-xs text-cyan-200">
                                {step.data}
                            </p>
                            <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-300 md:max-w-64">
                                {step.description}
                            </p>
                        </div>
                    </li>
                ))}
            </ol>
            <div className="mt-6 flex items-start gap-3 border-t border-white/15 pt-5 text-sm leading-6 text-slate-300">
                <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-cyan-300" />
                <p>{journey.detail}</p>
            </div>
        </figure>
    );
}
