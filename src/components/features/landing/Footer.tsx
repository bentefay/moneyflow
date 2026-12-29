/**
 * Landing Page Footer Component
 *
 * Footer with navigation links and copyright.
 *
 * Only destinations that exist are linked. Placeholder links are left out rather than pointed at
 * "#", which reads as a working link to both pointer and keyboard users.
 */

import Link from "next/link";

import { AppEntryLink } from "./AppEntryLink";
import { BrandLink } from "./BrandLink";

const footerLinks = {
    product: [
        { name: "What it does", href: "#features" },
        { name: "End-to-end encryption", href: "#security" }
    ],
    getStarted: [
        { name: "Create a vault", href: "/new-user" },
        { name: "Unlock your vault", href: "/unlock" }
    ]
};

const copyrightYear = new Date().getFullYear();

export function Footer() {
    return (
        <footer className="border-t border-zinc-200 bg-white dark:border-indigo-300/20 dark:bg-[#080d24]">
            <div className="mx-auto max-w-7xl px-6 py-12 lg:px-8">
                <h2 className="sr-only">Site footer</h2>
                <div className="xl:grid xl:grid-cols-3 xl:gap-8">
                    {/* Brand */}
                    <div className="space-y-4">
                        <BrandLink />
                        <p className="max-w-sm text-sm leading-6 text-zinc-600 dark:text-[#becbe7]">
                            Private categorising and allocating of shared transactions. Encrypted on
                            your device before it is stored.
                        </p>
                    </div>

                    {/* Links */}
                    <div className="mt-16 grid grid-cols-2 gap-8 xl:col-span-2 xl:mt-0">
                        <div>
                            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                                Product
                            </h3>
                            <ul className="mt-4 space-y-3">
                                {footerLinks.product.map((item) => (
                                    <li key={item.name}>
                                        <Link
                                            href={item.href}
                                            className="text-sm text-zinc-600 hover:text-zinc-900 dark:text-[#becbe7] dark:hover:text-white"
                                        >
                                            {item.name}
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <div>
                            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                                Get started
                            </h3>
                            <ul className="mt-4 space-y-3">
                                {footerLinks.getStarted.map((item) => (
                                    <li key={item.name}>
                                        <AppEntryLink
                                            href={item.href}
                                            className="text-sm text-zinc-600 hover:text-zinc-900 dark:text-[#becbe7] dark:hover:text-white"
                                        >
                                            {item.name}
                                        </AppEntryLink>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                </div>

                {/* Copyright */}
                <div className="mt-12 border-t border-zinc-200 pt-8 dark:border-indigo-300/20">
                    <p className="text-center text-xs text-zinc-600 dark:text-[#becbe7]">
                        &copy; {copyrightYear} MoneyTag
                    </p>
                </div>
            </div>
        </footer>
    );
}
