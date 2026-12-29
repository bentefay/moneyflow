"use client";

/**
 * Landing Page Header Component
 *
 * Navigation header with logo and action buttons.
 */

import { Menu } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

const navigation = [
    { name: "What it does", href: "#features" },
    { name: "Security", href: "#security" }
];

export function Header() {
    return (
        <header className="fixed inset-x-0 top-0 z-50 bg-white/80 backdrop-blur-md dark:bg-zinc-950/80">
            <div className="mx-auto max-w-7xl px-6 lg:px-8">
                <nav className="flex h-16 items-center justify-between" aria-label="Global">
                    {/* Logo */}
                    <div className="flex lg:flex-1">
                        <Link href="/" className="-m-1.5 p-1.5">
                            <div className="flex items-center gap-2">
                                <div
                                    aria-hidden="true"
                                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-cyan-600"
                                >
                                    <span className="text-sm font-bold text-white">M</span>
                                </div>
                                <span className="text-lg font-semibold text-zinc-900 dark:text-white">
                                    MoneyTag
                                </span>
                            </div>
                        </Link>
                    </div>

                    <div className="flex items-center lg:hidden">
                        <Button asChild variant="ghost" className="h-11">
                            <Link href="/unlock">Unlock</Link>
                        </Button>
                        <Sheet>
                            <SheetTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-11"
                                    aria-label="Open main menu"
                                >
                                    <Menu aria-hidden="true" />
                                </Button>
                            </SheetTrigger>
                            <SheetContent
                                side="right"
                                aria-describedby={undefined}
                                className="overflow-y-auto p-5 [&>button]:top-2 [&>button]:right-2 [&>button]:p-3"
                            >
                                <SheetTitle>Main menu</SheetTitle>
                                <nav aria-label="Mobile" className="flex flex-col gap-2">
                                    {navigation.map((item) => (
                                        <SheetClose key={item.href} asChild>
                                            <Link href={item.href} className="py-3">
                                                {item.name}
                                            </Link>
                                        </SheetClose>
                                    ))}
                                    <SheetClose asChild>
                                        <Link href="/unlock" className="py-3">
                                            Unlock
                                        </Link>
                                    </SheetClose>
                                    <SheetClose asChild>
                                        <Button asChild className="h-11 rounded-full">
                                            <Link href="/new-user">Create a vault</Link>
                                        </Button>
                                    </SheetClose>
                                </nav>
                            </SheetContent>
                        </Sheet>
                    </div>

                    {/* Desktop navigation */}
                    <div className="hidden lg:flex lg:gap-x-8">
                        {navigation.map((item) => (
                            <Link
                                key={item.name}
                                href={item.href}
                                className="text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                            >
                                {item.name}
                            </Link>
                        ))}
                    </div>

                    {/* Desktop CTA buttons */}
                    <div className="hidden lg:flex lg:flex-1 lg:justify-end lg:gap-x-4">
                        <Button asChild variant="ghost" size="sm">
                            <Link href="/unlock">Unlock</Link>
                        </Button>
                        <Button asChild size="sm" className="rounded-full">
                            <Link href="/new-user">Create a vault</Link>
                        </Button>
                    </div>
                </nav>
            </div>
        </header>
    );
}
