/**
 * Security Section Component
 *
 * Explains the security model and privacy properties of MoneyTag.
 *
 * Wording here is deliberately literal and states the limits of the model as plainly as its
 * strengths. Primitive names match the actual calls in src/lib/crypto, not the labels in the
 * surrounding comments.
 */

import { Server, Shield, Users } from "lucide-react";

import { EncryptionDiagram } from "./EncryptionDiagram";

const securityFeatures = [
    {
        title: "What the server can still see",
        description:
            "Membership and edit records identify you by a stable ID derived from your public key, without your name or email address. The server can link that ID across vaults and see update times and sizes. Names in your vault stay encrypted.",
        icon: Server
    },
    {
        title: "What happens when you remove a member",
        description:
            "Every member’s browser gets the same vault key. Removing someone stops sync but leaves that key unchanged. They keep any copies they saved. If they kept the key, they can also decrypt later updates they obtain elsewhere.",
        icon: Users
    }
];

export function SecuritySection() {
    return (
        <section
            id="security"
            className="scroll-mt-16 bg-zinc-50 py-12 sm:py-20 dark:bg-zinc-900/50"
        >
            <div className="mx-auto max-w-7xl px-6 lg:px-8">
                {/* Section Header */}
                <div className="mx-auto max-w-2xl text-center">
                    <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/30">
                        <Shield
                            className="h-6 w-6 text-green-600 dark:text-green-400"
                            aria-hidden="true"
                        />
                    </div>
                    <h2 className="text-3xl font-bold tracking-tight text-balance text-zinc-900 sm:text-4xl dark:text-white">
                        Your vault is <span className="whitespace-nowrap">end-to-end</span>{" "}
                        encrypted
                    </h2>
                    <p className="mt-6 text-lg leading-8 text-zinc-600 dark:text-zinc-400">
                        You and the people you invite can read your transactions. Your browser
                        encrypts them before they sync, so MoneyTag’s servers can’t read them.
                    </p>
                </div>

                <EncryptionDiagram />
                <div className="mx-auto mt-6 max-w-5xl">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {securityFeatures.map((feature) => (
                            <div
                                key={feature.title}
                                className="rounded-2xl border border-zinc-200 bg-white p-5 sm:p-8 dark:border-zinc-800 dark:bg-zinc-900"
                            >
                                <h3 className="flex items-center gap-3 text-lg font-semibold text-zinc-900 dark:text-white">
                                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-100 dark:bg-violet-900/30">
                                        <feature.icon
                                            className="h-5 w-5 text-violet-600 dark:text-violet-400"
                                            aria-hidden="true"
                                        />
                                    </span>
                                    {feature.title}
                                </h3>
                                <p className="mt-2 text-zinc-600 dark:text-zinc-400">
                                    {feature.description}
                                </p>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Recovery caveat */}
                <div className="mx-auto mt-12 max-w-3xl">
                    <p className="text-center text-sm leading-6 text-zinc-600 dark:text-zinc-400">
                        Keep your recovery phrase safe. If you lose your recovery phrase and access
                        to all your passkeys, MoneyTag cannot restore your access.
                    </p>
                </div>
            </div>
        </section>
    );
}
