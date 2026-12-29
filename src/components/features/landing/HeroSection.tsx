"use client";

import { ArrowRight, Lock, ShoppingBasket } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

export function HeroSection() {
    return (
        <section className="bg-gradient-to-br from-violet-50 via-white to-cyan-50 dark:from-violet-950/40 dark:via-zinc-950 dark:to-cyan-950/40">
            <div className="mx-auto grid max-w-7xl items-center gap-10 px-5 py-10 sm:px-8 sm:py-16 lg:grid-cols-2 lg:gap-16 lg:py-24">
                <div className="mx-auto max-w-xl">
                    <h1 className="text-4xl leading-tight font-bold tracking-tight text-balance text-zinc-900 sm:text-5xl xl:text-6xl dark:text-white">
                        Categorise and allocate{" "}
                        <span className="bg-gradient-to-r from-violet-700 to-cyan-700 bg-clip-text text-transparent dark:from-violet-400 dark:to-cyan-300 forced-colors:text-current">
                            household costs
                        </span>
                    </h1>
                    <p className="mt-5 text-lg leading-7 text-zinc-700 dark:text-zinc-300">
                        Import a CSV or OFX statement, tag groceries and bills, and split each cost
                        with your partner or housemates. See who owes whom in one shared vault.
                    </p>
                    <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2">
                        <Button asChild size="lg" className="h-12 rounded-full px-6">
                            <Link href="/new-user">
                                Create a vault <ArrowRight aria-hidden="true" />
                            </Link>
                        </Button>
                        <Link
                            className="py-3 text-sm font-semibold underline underline-offset-4"
                            href="#features"
                        >
                            See how it works
                        </Link>
                    </div>
                    <p className="mt-4 flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                        <Lock className="size-4 shrink-0" aria-hidden="true" />
                        Encrypted in your browser
                    </p>
                </div>

                <figure className="mx-auto w-full max-w-lg rounded-3xl border border-violet-200 bg-white p-5 shadow-xl shadow-violet-900/10 sm:p-8 dark:border-violet-900 dark:bg-zinc-900">
                    <figcaption className="text-sm font-semibold text-violet-700 dark:text-violet-300">
                        Example · Shared groceries
                    </figcaption>
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                            <ShoppingBasket
                                className="size-11 rounded-xl bg-violet-100 p-2 text-violet-700"
                                aria-hidden="true"
                            />
                            <div>
                                <p className="font-semibold">Supermarket</p>
                                <p className="text-muted-foreground text-sm">Paid by Alex</p>
                            </div>
                        </div>
                        <p className="text-2xl font-bold">$120.00</p>
                    </div>
                    <div
                        aria-hidden="true"
                        className="mt-6 flex h-3 gap-1 overflow-hidden rounded-full"
                    >
                        <div className="w-3/5 bg-violet-600" />
                        <div className="w-2/5 bg-cyan-500" />
                    </div>
                    <dl className="mt-5 space-y-3 tabular-nums">
                        <div className="flex justify-between">
                            <dt className="flex items-center gap-2">
                                <span className="size-3 rounded-full bg-violet-600" />
                                Alex · 60%
                            </dt>
                            <dd>$72.00</dd>
                        </div>
                        <div className="flex justify-between">
                            <dt className="flex items-center gap-2">
                                <span className="size-3 rounded-full bg-cyan-500" />
                                Sam · 40%
                            </dt>
                            <dd>$48.00</dd>
                        </div>
                    </dl>
                    <p className="mt-6 rounded-xl bg-cyan-50 p-4 text-center font-semibold text-cyan-900 dark:bg-cyan-950 dark:text-cyan-100">
                        Sam owes Alex $48.00
                    </p>
                </figure>
            </div>
        </section>
    );
}
