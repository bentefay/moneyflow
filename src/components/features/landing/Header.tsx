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

import { AppEntryLink } from "./AppEntryLink";
import { BrandLink } from "./BrandLink";

import styles from "./Fold.module.css";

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
                            <AppEntryLink href="/unlock">Unlock</AppEntryLink>
                        </Button>
                        <Button
                            asChild
                            className="min-h-[44px] rounded-full px-3 dark:bg-violet-600 dark:text-white dark:hover:bg-violet-700"
                        >
                            <AppEntryLink href="/new-user">Create</AppEntryLink>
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
                        <Button
                            asChild
                            size="sm"
                            className="rounded-full dark:bg-violet-600 dark:text-white dark:hover:bg-violet-700"
                        >
                            <AppEntryLink href="/new-user">Create a vault</AppEntryLink>
                        </Button>
                    </div>
                </nav>
            </div>
        </header>
    );
}
