"use client";

import { ArrowRight, Lock } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

import { AppEntryLink } from "./AppEntryLink";
import { HouseholdPreview } from "./HouseholdPreview";

import styles from "./Fold.module.css";

export function HeroSection() {
    return (
        <section className={`${styles.hero} isolate bg-white dark:bg-[#0c1233]`}>
            <div className="mx-auto grid max-w-7xl items-center gap-7 px-5 py-8 sm:px-8 sm:py-16 lg:grid-cols-[0.95fr_1.05fr] lg:gap-10 lg:py-24">
                <div className="mx-auto max-w-xl">
                    <h1 className="text-4xl leading-tight font-bold tracking-tight text-balance text-zinc-900 sm:text-5xl xl:text-6xl dark:text-white">
                        Categorise and allocate{" "}
                        <span
                            className={`${styles.tag} text-[#5d2ed3] [--tag:#96e7ef66] dark:text-[#111338] dark:[--hole:#111338] dark:[--tag:#50e6e5]`}
                        >
                            household costs
                        </span>
                    </h1>
                    <p className="mt-5 text-base leading-6 text-zinc-700 sm:text-lg sm:leading-7 dark:text-[#dae3ff]">
                        Import a CSV or OFX statement, tag groceries and bills, and split each cost
                        with your partner or housemates. See who owes what.
                    </p>
                    <p className="mt-3 text-base leading-6 text-zinc-700 sm:text-lg sm:leading-7 dark:text-[#dae3ff]">
                        Next time, drag and drop your statement. MoneyTag applies your saved rules
                        automatically.
                    </p>
                    <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2">
                        <Button
                            asChild
                            size="lg"
                            className="h-12 rounded-full bg-violet-700 px-6 text-white hover:bg-violet-800 dark:bg-violet-600 dark:hover:bg-violet-700"
                        >
                            <AppEntryLink href="/new-user">
                                Create a vault <ArrowRight aria-hidden="true" />
                            </AppEntryLink>
                        </Button>
                        <Link
                            className="py-3 text-sm font-semibold underline underline-offset-4"
                            href="#features"
                        >
                            See how it works
                        </Link>
                    </div>
                    <p className="mt-4 flex items-start gap-2 text-sm text-zinc-600 dark:text-[#becbe7]">
                        <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        <span>
                            End-to-end encrypted
                            <span className="hidden min-[420px]:inline"> · </span>
                            <span className="block min-[420px]:inline">
                                We can’t read your transactions
                            </span>
                        </span>
                    </p>
                </div>

                <HouseholdPreview />
            </div>
        </section>
    );
}
