"use client";

/**
 * Landing Page Header Component
 *
 * Navigation header with logo and action buttons.
 */

import { Layers, Menu, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { BrandLink } from "./BrandLink";

import styles from "./Fold.module.css";

import { AppEntryLink } from "./AppEntryLink";

const navigation = [
    { name: "What it does", href: "#features", icon: Layers },
    { name: "Security", href: "#security", icon: ShieldCheck }
];

export function Header() {
    const [menuOpen, setMenuOpen] = useState(false);

    const headerRef = useRef<HTMLElement>(null);

    useEffect(() => {
        const header = headerRef.current;
        const hero = document.querySelector(`.${styles.hero}`);
        if (!header || !hero || typeof ResizeObserver === "undefined") return;

        const observer = new ResizeObserver(([entry]) => {
            if (entry) header.style.setProperty("--hero-height", `${entry.contentRect.height}px`);
        });
        observer.observe(hero);
        return () => observer.disconnect();
    }, []);

    return (
        <header
            ref={headerRef}
            className={`${styles.header} fixed inset-x-0 top-0 z-50 bg-white/80 backdrop-blur-md dark:bg-[#090e29]/90 dark:[--lines:0.36]`}
        >
            <div className="mx-auto max-w-7xl pr-2 pl-4 sm:px-6 lg:px-8">
                <nav className="flex h-16 items-center justify-between" aria-label="Global">
                    {/* Logo */}
                    <div className="flex lg:flex-1 max-[360px]:[&_span]:sr-only [&>a]:min-h-[44px] [&>a]:min-w-[44px]">
                        <BrandLink />
                    </div>

                    <div className="flex items-center gap-1 lg:hidden">
                        <Button asChild variant="ghost" className="min-h-[44px] px-2">
                            <Link href="/unlock">Unlock</Link>
                        </Button>
                        <Button
                            asChild
                            className="min-h-[44px] rounded-full px-3 dark:bg-violet-600 dark:text-white dark:hover:bg-violet-700"
                        >
                            <Link href="/new-user">Create</Link>
                        </Button>
                        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                            <PopoverTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="data-[state=open]:bg-accent size-[44px] rounded-full"
                                    aria-label="Open main menu"
                                >
                                    <Menu className="size-5" aria-hidden="true" />
                                </Button>
                            </PopoverTrigger>
                            <PopoverContent
                                align="end"
                                sideOffset={8}
                                aria-label="Main menu"
                                className="max-h-(--radix-popover-content-available-height) w-48 overflow-y-auto rounded-2xl p-1.5 lg:hidden"
                            >
                                <nav aria-label="Mobile">
                                    {navigation.map(({ href, name, icon: Icon }) => (
                                        <Link
                                            key={href}
                                            href={href}
                                            onClick={() => setMenuOpen(false)}
                                            className="hover:bg-accent focus-visible:bg-accent focus-visible:ring-ring flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                                        >
                                            <Icon
                                                aria-hidden="true"
                                                className="text-muted-foreground size-4"
                                            />
                                            {name}
                                        </Link>
                                    ))}
                                </nav>
                            </PopoverContent>
                        </Popover>
                    </div>

                    {/* Desktop navigation */}
                    <div className="hidden lg:flex lg:gap-x-8">
                        {navigation.map((item) => (
                            <Link
                                key={item.name}
                                href={item.href}
                                className="text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900 dark:text-[#becbe7] dark:hover:text-white"
                            >
                                {item.name}
                            </Link>
                        ))}
                    </div>

                    {/* Desktop CTA buttons */}
                    <div className="hidden lg:flex lg:flex-1 lg:justify-end lg:gap-x-4">
                        <Button asChild variant="ghost" size="sm">
                            <AppEntryLink href="/unlock">Unlock</AppEntryLink>
                        </Button>
                        <Button asChild size="sm" className="rounded-full">
                            <AppEntryLink href="/new-user">Create a vault</AppEntryLink>
                        </Button>
                    </div>
                </nav>
            </div>

            {/* Mobile menu */}
            {mobileMenuOpen && (
                <div className="lg:hidden">
                    <div className="fixed inset-0 z-50" />
                    <div className="fixed inset-y-0 right-0 z-50 w-full overflow-y-auto bg-white px-6 py-6 sm:max-w-sm sm:ring-1 sm:ring-zinc-900/10 dark:bg-zinc-900 dark:sm:ring-zinc-800">
                        <div className="flex items-center justify-between">
                            <Link href="/" className="-m-1.5 p-1.5">
                                <span className="sr-only">MoneyTag</span>
                                <div className="flex items-center gap-2">
                                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-cyan-600">
                                        <span className="text-sm font-bold text-white">M</span>
                                    </div>
                                    <span className="text-lg font-semibold text-zinc-900 dark:text-white">
                                        MoneyTag
                                    </span>
                                </div>
                            </Link>
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="-m-2.5"
                                onClick={() => setMobileMenuOpen(false)}
                            >
                                <span className="sr-only">Close menu</span>
                                <X className="h-6 w-6" aria-hidden="true" />
                            </Button>
                        </div>
                        <div className="mt-6 flow-root">
                            <div className="-my-6 divide-y divide-zinc-500/10 dark:divide-zinc-800">
                                <div className="space-y-2 py-6">
                                    {navigation.map((item) => (
                                        <a
                                            key={item.name}
                                            href={item.href}
                                            className="-mx-3 block rounded-lg px-3 py-2 text-base font-medium text-zinc-900 hover:bg-zinc-50 dark:text-white dark:hover:bg-zinc-800"
                                            onClick={() => setMobileMenuOpen(false)}
                                        >
                                            {item.name}
                                        </a>
                                    ))}
                                </div>
                                <div className="space-y-2 py-6">
                                    <AppEntryLink
                                        href="/unlock"
                                        className="-mx-3 block rounded-lg px-3 py-2.5 text-base font-medium text-zinc-900 hover:bg-zinc-50 dark:text-white dark:hover:bg-zinc-800"
                                        onClick={() => setMobileMenuOpen(false)}
                                    >
                                        Unlock
                                    </AppEntryLink>
                                    <AppEntryLink
                                        href="/new-user"
                                        className="-mx-3 block rounded-lg bg-violet-600 px-3 py-2.5 text-center text-base font-medium text-white hover:bg-violet-500"
                                        onClick={() => setMobileMenuOpen(false)}
                                    >
                                        Create a vault
                                    </AppEntryLink>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </header>
    );
}
