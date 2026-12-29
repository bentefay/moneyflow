/**
 * Features Section Component
 *
 * Displays the key features of MoneyTag in a grid layout.
 *
 * Every entry here must map to a capability a user can reach today. Nothing is listed ahead of
 * shipping it.
 */

import {
    FileUp,
    Lock,
    RefreshCw,
    Smartphone,
    SplitSquareHorizontal,
    Tags,
    Users,
    Wand2
} from "lucide-react";

import styles from "./Fold.module.css";

const features = [
    {
        name: "CSV and OFX import",
        description:
            "Load statements as CSV or OFX. The format is detected for you, columns are mapped, and rows that look like ones you already have are flagged before anything is added.",
        icon: FileUp,
        color: "text-amber-600 dark:text-amber-400",
        bgColor: "bg-amber-100 dark:bg-amber-500/20"
    },
    {
        name: "Nested tags",
        description:
            "Sort transactions with tags that nest, so you can keep a broad category and its detail at the same time. Edit one transaction inline or a whole selection at once.",
        icon: Tags,
        color: "text-violet-600 dark:text-violet-400",
        bgColor: "bg-violet-100 dark:bg-violet-500/20"
    },
    {
        name: "Allocations to people",
        description:
            "Split a transaction across the people in your vault by percentage. See who owes whom and open a balance to see the transactions behind it.",
        icon: SplitSquareHorizontal,
        color: "text-cyan-600 dark:text-cyan-400",
        bgColor: "bg-cyan-100 dark:bg-cyan-500/20"
    },
    {
        name: "Rules that carry forward",
        description:
            "Save the way you handled a transaction as a rule. Your tags, aliases and allocations are then applied to matching transactions as they arrive in new imports.",
        icon: Wand2,
        color: "text-emerald-600 dark:text-emerald-400",
        bgColor: "bg-emerald-100 dark:bg-emerald-500/20"
    },
    {
        name: "Shared vaults",
        description:
            "Invite your partner or housemates to a shared vault. Each person unlocks it with their own credentials.",
        icon: Users,
        color: "text-blue-600 dark:text-blue-400",
        bgColor: "bg-blue-100 dark:bg-blue-500/20"
    },
    {
        name: "Edit together in real time",
        description:
            "Work in the same vault at once and see which transactions others are editing.",
        icon: RefreshCw,
        color: "text-teal-600 dark:text-teal-400",
        bgColor: "bg-teal-100 dark:bg-teal-500/20"
    },
    {
        name: "Encrypted on your device",
        description:
            "Your browser encrypts transactions before syncing them. The server stores encrypted changes without seeing the amounts or tags.",
        icon: Lock,
        color: "text-green-600 dark:text-green-400",
        bgColor: "bg-green-100 dark:bg-green-500/20"
    },
    {
        name: "Saves locally first",
        description:
            "Changes are written to your browser first and pushed when the network allows, so you can keep working when your connection drops. Runs in a browser, no install.",
        icon: Smartphone,
        color: "text-rose-600 dark:text-rose-400",
        bgColor: "bg-rose-100 dark:bg-rose-500/20"
    }
];

export function FeaturesSection() {
    return (
        <section
            id="features"
            className={`${styles.features} relative isolate scroll-mt-16 bg-[#f6f7fc] py-12 text-zinc-900 sm:py-20 dark:bg-[#141b42] dark:text-white dark:[--wash:#8056ff38]`}
        >
            <div className="mx-auto max-w-7xl px-6 lg:px-8">
                <div className="mx-auto max-w-3xl text-center">
                    <h2 className="text-[clamp(1.625rem,5vw,2.75rem)] leading-[1.15] font-bold tracking-[-0.04em] text-balance">
                        MoneyTag takes the transactions you already have and makes them{" "}
                        <em className="text-violet-700 shadow-[inset_0_-0.24em_0_#22d3ee40] dark:text-[#62efea] dark:shadow-[inset_0_-0.24em_0_#895afa55]">
                            legible.
                        </em>
                    </h2>
                    <p className="mx-auto mt-6 max-w-2xl text-lg leading-8 text-pretty text-zinc-600 dark:text-[#d0dcfa]">
                        Tag transactions, split them between the right people and save rules for
                        future statements. MoneyTag does not set budgets, track you against limits
                        or tell you how to spend.
                    </p>
                </div>

                {/* Features Grid */}
                <div className="mx-auto mt-10 max-w-5xl sm:mt-14">
                    <dl className="grid grid-cols-1 gap-x-10 gap-y-4 sm:gap-y-6 md:grid-cols-2">
                        {features.map((feature) => (
                            <div
                                key={feature.name}
                                className="border-t border-violet-900/15 pt-3.5 sm:pt-5.5 dark:border-indigo-300/30"
                            >
                                <dt className="flex items-center gap-3 text-lg leading-7 font-semibold">
                                    <div
                                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${feature.bgColor}`}
                                    >
                                        <feature.icon
                                            className={`h-6 w-6 ${feature.color}`}
                                            aria-hidden="true"
                                        />
                                    </div>
                                    {feature.name}
                                </dt>
                                <dd className="mt-2 text-base leading-7 text-zinc-600 dark:text-[#d0dcfa]">
                                    {feature.description}
                                </dd>
                            </div>
                        ))}
                    </dl>
                </div>
            </div>
        </section>
    );
}
