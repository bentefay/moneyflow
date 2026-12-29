/**
 * Vault Settings Page
 *
 * Allows users to configure vault-level preferences such as default currency.
 * This page is the default landing page for newly created vaults.
 */

import { KeyRound, SlidersHorizontal } from "lucide-react";

import { PasskeyManager } from "@/components/features/identity";
import { SessionSettings } from "@/components/features/identity/SessionSettings";
import { AccessMembersSection } from "@/components/features/vault/AccessMembersSection";
import { VaultSettingsForm } from "@/components/features/vault/VaultSettingsForm";
import { VaultPageHeader } from "@/components/features/VaultPageHeader";

export default function SettingsPage() {
    return (
        <div className="flex h-full flex-col">
            {/* Page header */}
            <VaultPageHeader title="Vault Settings" className="px-[12px] md:px-6">
                <nav
                    aria-label="Vault settings sections"
                    className="bg-muted mt-2 flex justify-between rounded-lg px-1 text-sm font-medium md:hidden"
                >
                    <a
                        className="hover:bg-accent flex min-h-[44px] items-center rounded-md px-2"
                        href="#preferences"
                    >
                        Preferences
                    </a>
                    <a
                        className="hover:bg-accent flex min-h-[44px] items-center rounded-md px-2"
                        href="#access"
                    >
                        Access
                    </a>
                    <a
                        className="hover:bg-accent flex min-h-[44px] items-center rounded-md px-2"
                        href="#recovery"
                    >
                        Recovery
                    </a>
                </nav>
            </VaultPageHeader>
            <div className="flex-1 overflow-auto px-[12px] md:px-6">
                <div className="max-w-3xl divide-y">
                    <section id="preferences" className="py-6">
                        <h2 className="flex items-center gap-2 text-lg font-semibold">
                            <SlidersHorizontal aria-hidden="true" className="size-5" />
                            Preferences
                        </h2>
                        <p className="text-muted-foreground mt-1 mb-5 text-sm">
                            Changes are saved automatically.
                        </p>
                        <VaultSettingsForm />
                    </section>
                    <SessionSettings>
                        <div id="access" className="py-6">
                            <AccessMembersSection />
                        </div>
                        <section id="recovery" className="space-y-4 py-6">
                            <h2 className="flex items-center gap-2 text-lg font-semibold">
                                <KeyRound aria-hidden="true" className="size-5" />
                                Recovery and passkeys
                            </h2>
                            <p className="text-muted-foreground text-sm">
                                Keep your 12 recovery words somewhere safe. You’ll need them if you
                                lose access to your passkeys.
                            </p>
                            <PasskeyManager />
                        </section>
                    </SessionSettings>
                </div>
            </div>
        </div>
    );
}
