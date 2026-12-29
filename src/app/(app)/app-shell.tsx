"use client";

/**
 * App Shell Layout
 *
 * Authenticated app layout with sidebar navigation.
 * Protected by AuthGuard - redirects unauthenticated users to /unlock.
 *
 * Features:
 * - Collapsible sidebar on desktop (md+)
 * - Collapsed navigation opens over the page on hover or keyboard focus
 * - Mobile (<md) shows top bar with hamburger menu opening a full-screen drawer
 */

import {
    Bot,
    Building2,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    FileDown,
    LogOut,
    Menu,
    Receipt,
    Search,
    Settings,
    Tags,
    TextCursorInput,
    Users
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
    CommandRegistryProvider,
    GlobalCommands,
    useCommandSurfaces,
    useShortcutPlatform
} from "@/components/features/commands";
import { ImportFileTransferProvider } from "@/components/features/import/ImportFileTransferProvider";
import { PresenceAvatarGroup } from "@/components/features/presence/PresenceAvatarGroup";
import { UndoCommands, UndoControls } from "@/components/features/undo/UndoControls";
import { VaultLoading } from "@/components/features/vault/VaultLoading";
import { VaultSelector } from "@/components/features/vault/VaultSelector";
import { ActiveVaultProvider } from "@/components/providers/active-vault-provider";
import { DateLocaleProvider } from "@/components/providers/date-locale-provider";
import {
    useVaultPresenceContext,
    VaultPresenceProvider
} from "@/components/providers/vault-presence-provider";
import { VaultProvider } from "@/components/providers/vault-provider";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SyncStatus } from "@/components/ui/sync-status";
import { useActiveVault } from "@/hooks/use-active-vault";
import { useSessionLock } from "@/hooks/use-session-lock";
import { SyncStatusProvider, usePollUnsavedChanges, useSyncStatus } from "@/hooks/use-sync-status";
import { AuthGuard } from "@/lib/auth";
import { formatBinding, GLOBAL_COMMANDS } from "@/lib/commands";
import { usePeople, useVaultPreferences } from "@/lib/crdt/context";
import { resolveMemberDisplayName } from "@/lib/crdt/person";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

interface NavItem {
    href: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
}

const mainNavItems: NavItem[] = [
    { href: "/transactions", label: "Transactions", icon: Receipt },
    { href: "/accounts", label: "Accounts", icon: Building2 },
    { href: "/people", label: "People", icon: Users },
    { href: "/tags", label: "Tags", icon: Tags },
    { href: "/tx-descriptions", label: "Tx Descriptions", icon: TextCursorInput },
    { href: "/statuses", label: "Statuses", icon: CheckCircle2 },
    { href: "/automations", label: "Automations", icon: Bot },
    { href: "/imports", label: "Imports", icon: FileDown }
];

const bottomNavItems: NavItem[] = [{ href: "/settings", label: "Vault Settings", icon: Settings }];

export default function AppLayout({ children }: { children: React.ReactNode }) {
    return (
        <AuthGuard fallback={<VaultLoading />}>
            <SessionBoundary>{children}</SessionBoundary>
        </AuthGuard>
    );
}

function SessionBoundary({ children }: { children: React.ReactNode }) {
    const vaultDisconnectRef = useRef<(() => Promise<void>) | null>(null);
    const registerVaultDisconnect = useCallback((disconnect: () => Promise<void>) => {
        vaultDisconnectRef.current = disconnect;
        return () => {
            if (vaultDisconnectRef.current === disconnect) vaultDisconnectRef.current = null;
        };
    }, []);
    const presenceRef = useRef<(() => Promise<void>) | null>(null);
    const disconnectVault = useCallback(async () => {
        await vaultDisconnectRef.current?.();
        await presenceRef.current?.().catch(() => undefined);
    }, []);

    const { lock, locking, failed } = useSessionLock(disconnectVault);
    return (
        <>
            {locking && (
                <dialog
                    ref={(element) => {
                        if (element && !element.open) element.showModal();
                    }}
                    onCancel={(event) => event.preventDefault()}
                    aria-label="Locking vault"
                    className="bg-background backdrop:bg-background fixed inset-0 m-0 grid h-dvh max-h-none w-screen max-w-none place-items-center p-6"
                >
                    <div className="max-w-sm space-y-4 text-center">
                        <h1 className="font-semibold">
                            {failed ? "Saving changes before locking" : "Locking vault…"}
                        </h1>
                        {failed && (
                            <>
                                <p>
                                    Keep this tab open. Some changes are only in memory. We’ll retry
                                    automatically when storage or your connection is available.
                                </p>
                                <Button onClick={() => void lock(false)}>Retry now</Button>
                            </>
                        )}
                    </div>
                </dialog>
            )}
            <div hidden={locking} inert={locking}>
                <ActiveVaultProvider>
                    <SyncStatusProvider>
                        <VaultProvider registerDisconnect={registerVaultDisconnect}>
                            <VaultPresenceProvider>
                                <DateLocaleProvider>
                                    <CommandRegistryProvider>
                                        <AppLayoutContent
                                            presenceRef={presenceRef}
                                            handleLogout={() => void lock(true)}
                                        >
                                            {children}
                                        </AppLayoutContent>
                                    </CommandRegistryProvider>
                                </DateLocaleProvider>
                            </VaultPresenceProvider>
                        </VaultProvider>
                    </SyncStatusProvider>
                </ActiveVaultProvider>
            </div>
        </>
    );
}

function AppLayoutContent({
    children,
    presenceRef,
    handleLogout
}: {
    children: React.ReactNode;
    presenceRef: React.RefObject<(() => Promise<void>) | null>;
    handleLogout: () => void;
}) {
    const [isCollapsed, setIsCollapsed] = useState(false);
    const [previewOpen, setPreviewOpen] = useState(false);
    const compact = isCollapsed && !previewOpen;
    const expandButton = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (!previewOpen) return;
        const dismiss = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            const button = expandButton.current;
            if (button?.closest("aside")?.contains(document.activeElement)) button.focus();
            setPreviewOpen(false);
        };
        document.addEventListener("keydown", dismiss);
        return () => document.removeEventListener("keydown", dismiss);
    }, [previewOpen]);

    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
    const { activeVault } = useActiveVault();

    // Get vault name from CRDT preferences (single source of truth)
    const preferences = useVaultPreferences();
    const currentVaultName = preferences?.name;

    const vaultListQuery = trpc.vault.list.useQuery();

    const vaultOptions = useMemo(() => {
        const vaults = vaultListQuery.data?.vaults ?? [];
        return vaults.map((v) => {
            // Server doesn't store vault names, use placeholder for non-active vaults
            return { id: v.id, name: "Vault", role: v.role };
        });
    }, [vaultListQuery.data]);

    // Presence for the active vault, shared with the transactions table via the provider.
    const {
        presentIdentities,
        isConnected,
        disconnect: disconnectPresence
    } = useVaultPresenceContext();

    // Presence avatars show the member's name, never their pubkeyHash (UR-003). The people map is
    // the join: a person's linkedUserId is the member's pubkeyHash.
    const people = usePeople();
    const presentUsers = useMemo(
        () =>
            presentIdentities.map((userId) => ({
                userId,
                displayName: resolveMemberDisplayName(people, userId),
                isOnline: true
            })),
        [people, presentIdentities]
    );

    // Get sync status from context
    const { state: syncState } = useSyncStatus();

    // Poll for unsaved changes (until SyncManager is fully integrated)
    const hasUnsavedChanges = usePollUnsavedChanges(activeVault?.id ?? null, 2000);

    const isVaultsLoading = vaultListQuery.isLoading;

    useEffect(() => {
        presenceRef.current = disconnectPresence;
        return () => {
            presenceRef.current = null;
        };
    }, [presenceRef, disconnectPresence]);

    const handleNavClick = () => {
        setPreviewOpen(false);
        setIsMobileMenuOpen(false);
    };

    // Shared navigation content for both mobile drawer and desktop sidebar
    const navigationContent = (isMobile: boolean) => (
        <>
            {/* Main Navigation */}
            <nav className="flex-1 space-y-1 p-2">
                {mainNavItems.map((item) => (
                    <NavLink
                        key={item.href}
                        item={item}
                        isCollapsed={!isMobile && compact}
                        onClick={handleNavClick}
                    />
                ))}
            </nav>

            <div className="p-2 pt-0">
                <CommandPaletteButton isCollapsed={!isMobile && compact} onClick={handleNavClick} />
            </div>

            {/* Bottom Navigation */}
            <nav className="space-y-1 border-t p-2">
                {bottomNavItems.map((item) => (
                    <NavLink
                        key={item.href}
                        item={item}
                        isCollapsed={!isMobile && compact}
                        onClick={handleNavClick}
                    />
                ))}
                <Button
                    variant="ghost"
                    aria-label="Lock"
                    onClick={handleLogout}
                    className="text-muted-foreground hover:text-accent-foreground w-full min-w-0 justify-start overflow-hidden font-medium max-md:min-h-[44px] md:has-[>svg]:pl-4"
                >
                    <LogOut className="h-4 w-4 shrink-0" />
                    {(isMobile || !compact) && (
                        <span className="min-w-0 overflow-hidden whitespace-nowrap">Lock</span>
                    )}
                </Button>
            </nav>
        </>
    );

    return (
        <div className="flex h-screen flex-col md:flex-row">
            <UndoCommands />
            <GlobalCommands />
            {/* Mobile Top Bar */}
            <header className="bg-card flex h-14 shrink-0 items-center justify-between border-b px-3 md:hidden">
                {/* Logo */}
                <Link
                    href="/transactions"
                    aria-label="MoneyTag"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 text-lg font-semibold"
                >
                    <Image src="/icon.svg" alt="" width={22} height={22} />
                    <span className="max-[375px]:sr-only">MoneyTag</span>
                </Link>

                {/* Right side: Presence + Menu */}
                <div className="flex items-center gap-2">
                    <UndoControls className="gap-0 [&_button]:size-[44px]" />
                    {isConnected && presentUsers.length > 0 && (
                        <PresenceAvatarGroup users={presentUsers} size="sm" max={2} />
                    )}
                    <Button
                        variant="ghost"
                        size="icon"
                        className="size-[44px]"
                        onClick={() => setIsMobileMenuOpen(true)}
                        aria-label="Open menu"
                    >
                        <Menu className="h-5 w-5" />
                    </Button>
                </div>
            </header>

            {/* Mobile Drawer */}
            <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
                <SheetContent
                    side="left"
                    className="flex w-80 flex-col overflow-y-auto p-0 [&>nav]:shrink-0"
                >
                    <SheetHeader className="border-b p-4">
                        <SheetTitle className="flex items-center gap-2">
                            <Image src="/icon.svg" alt="" width={22} height={22} />
                            MoneyTag
                        </SheetTitle>
                    </SheetHeader>

                    {/* Vault Selector & Status */}
                    <div className="space-y-3 border-b p-4">
                        <VaultSelector
                            vaults={vaultOptions}
                            currentVaultName={currentVaultName}
                            isLoading={isVaultsLoading}
                        />
                        <SyncStatus
                            state={syncState}
                            hasUnsavedChanges={hasUnsavedChanges}
                            showLabel
                        />
                    </div>

                    {navigationContent(true)}
                </SheetContent>
            </Sheet>

            {/* Desktop Sidebar */}
            <div
                className={cn(
                    "relative hidden shrink-0 transition-[width] duration-300 motion-reduce:transition-none md:block",
                    isCollapsed ? "w-16" : "w-64"
                )}
            >
                <aside
                    className={cn(
                        "bg-card absolute inset-y-0 left-0 flex w-full flex-col overflow-x-hidden overflow-y-auto border-r",
                        previewOpen && "z-40 w-64 shadow-xl"
                    )}
                    onPointerEnter={(event) => {
                        if (isCollapsed && event.pointerType !== "touch") setPreviewOpen(true);
                    }}
                    onPointerLeave={(event) => {
                        if (!event.currentTarget.querySelector(":focus-visible"))
                            setPreviewOpen(false);
                    }}
                    onFocus={(event) => {
                        if (isCollapsed && event.target.matches(":focus-visible"))
                            setPreviewOpen(true);
                    }}
                    onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget))
                            setPreviewOpen(false);
                    }}
                >
                    <div className="flex h-12 shrink-0 items-center justify-between gap-1 border-b px-3">
                        {!compact && (
                            <Link
                                href="/transactions"
                                onClick={handleNavClick}
                                aria-label="MoneyTag"
                                className="hover:bg-accent inline-flex size-10 shrink-0 items-center justify-center rounded-md"
                            >
                                <Image src="/icon.svg" alt="" width={28} height={28} />
                            </Link>
                        )}
                        {!compact && <UndoControls className="ml-auto" />}
                        <Button
                            ref={expandButton}
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => {
                                setPreviewOpen(false);
                                setIsCollapsed(!isCollapsed);
                            }}
                            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                            className={cn("shrink-0", isCollapsed && "order-first ml-1")}
                        >
                            {isCollapsed ? <ChevronRight /> : <ChevronLeft />}
                        </Button>
                    </div>

                    <div className="flex min-w-0 shrink-0 flex-col items-stretch border-b p-3">
                        <VaultSelector
                            classNames={{
                                button: cn(
                                    "h-[42px] w-full min-w-0 overflow-hidden whitespace-nowrap",
                                    isCollapsed && "px-1.5"
                                )
                            }}
                            className="min-w-0"
                            vaults={vaultOptions}
                            currentVaultName={currentVaultName}
                            isLoading={isVaultsLoading}
                            showAvatar
                        />
                        <div
                            className={cn(
                                "border-border bg-muted flex h-9 max-w-full min-w-0 items-center justify-between gap-4 self-start overflow-hidden rounded-b-lg border py-1 whitespace-nowrap",
                                isCollapsed ? "pl-1.5" : "ml-1 pl-2",
                                compact ? "w-full" : "pr-4"
                            )}
                        >
                            <SyncStatus
                                state={syncState}
                                hasUnsavedChanges={hasUnsavedChanges}
                                iconMode
                                showLabel={!compact}
                            />
                            {!compact && isConnected && presentUsers.length > 0 && (
                                <PresenceAvatarGroup users={presentUsers} size="sm" />
                            )}
                        </div>
                    </div>

                    {navigationContent(false)}
                </aside>
            </div>

            {/* Main Content Area - allows vertical scrolling for non-virtualized pages */}
            <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
                <ImportFileTransferProvider
                    key={activeVault?.id ?? "no-active-vault"}
                    scopeKey={activeVault?.id ?? null}
                >
                    {children}
                </ImportFileTransferProvider>
            </main>
        </div>
    );
}

/** The visible way into the command palette, labelled with its shortcut. */
function CommandPaletteButton({
    isCollapsed,
    onClick
}: {
    isCollapsed: boolean;
    onClick?: () => void;
}) {
    const { openPalette } = useCommandSurfaces();
    const platform = useShortcutPlatform();
    const shortcut = formatBinding(GLOBAL_COMMANDS.commandPalette.shortcut.keys[0], platform);

    return (
        <Button
            variant="ghost"
            onClick={() => {
                onClick?.();
                openPalette();
            }}
            aria-label="Commands"
            aria-keyshortcuts={platform === "mac" ? "Meta+K" : "Control+K"}
            data-testid="command-palette-button"
            className="text-muted-foreground hover:text-accent-foreground w-full min-w-0 justify-start overflow-hidden font-medium max-md:min-h-[44px] md:has-[>svg]:pl-4"
        >
            <Search className="h-4 w-4 shrink-0" />
            {!isCollapsed && (
                <>
                    <span className="min-w-0 overflow-hidden whitespace-nowrap">Commands</span>
                    <Kbd className="ml-auto">{shortcut}</Kbd>
                </>
            )}
        </Button>
    );
}

function NavLink({
    item,
    isCollapsed,
    onClick
}: {
    item: NavItem;
    isCollapsed: boolean;
    onClick?: () => void;
}) {
    const pathname = usePathname();
    const Icon = item.icon;
    const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);

    return (
        <Link
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            aria-label={item.label}
            onClick={onClick}
            className={cn(
                "hover:bg-accent hover:text-accent-foreground flex min-h-9 min-w-0 items-center gap-3 overflow-hidden rounded-md px-3 py-2 text-sm whitespace-nowrap max-md:min-h-[44px] md:pl-4",
                isActive
                    ? "bg-violet-500/10 font-semibold text-violet-800 shadow-[inset_3px_0_0_var(--color-violet-500)] dark:text-violet-300"
                    : "text-muted-foreground font-medium"
            )}
        >
            <Icon className="h-4 w-4 shrink-0" />
            {!isCollapsed && (
                <span className="min-w-0 overflow-hidden whitespace-nowrap">{item.label}</span>
            )}
        </Link>
    );
}
