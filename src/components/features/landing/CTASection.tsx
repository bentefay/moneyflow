"use client";

/**
 * CTA Section Component
 *
 * Final call-to-action section encouraging users to get started.
 */

import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";

import { AppEntryLink } from "./AppEntryLink";

export function CTASection() {
    return (
        <section className="py-12 sm:py-20 dark:bg-[#0e1636]">
            <div className="mx-auto max-w-7xl px-6 lg:px-8">
                <div className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-violet-800 to-cyan-800 px-5 py-12 shadow-lg sm:px-12 sm:py-16 dark:from-[#6431ce] dark:to-[#00657d]">
                    <div className="mx-auto max-w-2xl text-center">
                        <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
                            Start with your last statement
                        </h2>
                        <p className="mx-auto mt-6 max-w-xl text-lg leading-8 text-white">
                            Create a vault, import a CSV or OFX file, and start tagging and
                            allocating. Nothing to install and no card required.
                        </p>
                        <div className="mt-10 flex items-center justify-center gap-4">
                            <Button
                                asChild
                                size="lg"
                                className="h-12 rounded-full bg-white px-8 text-violet-600 hover:bg-violet-50"
                            >
                                <AppEntryLink href="/new-user">
                                    Create a vault
                                    <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                                </AppEntryLink>
                            </Button>
                        </div>
                        <p className="mt-6 text-sm text-white">
                            No email or password. You unlock with a 12-word recovery phrase or a
                            passkey.
                        </p>
                    </div>
                </div>
            </div>
        </section>
    );
}
