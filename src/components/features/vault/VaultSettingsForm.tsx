"use client";

/**
 * VaultSettingsForm Component
 *
 * Form for editing settings shown on the settings page. Currently supports:
 * - Vault name
 * - Default currency selection for new accounts
 * - Date presentation, which is per-viewer rather than vault-wide
 *
 * Settings are persisted immediately to the vault's CRDT state via loro-mirror.
 */

import { useDateFormatPreference } from "@/components/providers/date-locale-provider";
import { Input } from "@/components/ui/input";
import { usePubkeyHash } from "@/hooks/use-identity";
import { useTypingSync } from "@/hooks/use-sync-status";
import {
    usePersistDateFormat,
    useVaultAction,
    useVaultEditAction,
    useVaultPreferences
} from "@/lib/crdt/context";
import { DEFAULT_CURRENCY, DEFAULT_VAULT_NAME } from "@/lib/crdt/defaults";
import { type DateFormatPreference } from "@/lib/domain/date-format-preference";

import { CurrencySelector } from "./CurrencySelector";
import { DateFormatSelector } from "./DateFormatSelector";

export interface VaultSettingsFormProps {
    /** Additional CSS classes */
    className?: string;
}

/**
 * Form component for vault settings.
 * Changes are automatically persisted to the vault's CRDT document.
 */
export function VaultSettingsForm({ className }: VaultSettingsFormProps) {
    const typing = useTypingSync();
    const preferences = useVaultPreferences();
    const vaultName = preferences?.name ?? DEFAULT_VAULT_NAME;
    const defaultCurrency = preferences?.defaultCurrency ?? DEFAULT_CURRENCY;

    // Create mutation action for updating vault name
    const vaultNameEdit = useVaultEditAction((state, name: string) => {
        state.preferences.name = name;
    });

    // Create mutation action for updating default currency
    const setDefaultCurrency = useVaultAction((state, currency: string) => {
        state.preferences.defaultCurrency = currency;
    });

    // Date presentation is stored against the viewer, not the vault, so members in different
    // countries each read dates their own way.
    const pubkeyHash = usePubkeyHash();
    const dateFormat = useDateFormatPreference();
    const persistDateFormat = usePersistDateFormat();
    const setDateFormat = (preference: DateFormatPreference) => {
        if (pubkeyHash == null) return;
        persistDateFormat({ pubkeyHash, dateFormat: preference });
    };

    return (
        <div className={className}>
            <div className="max-w-md space-y-5">
                <div>
                    <label htmlFor="vault-name" className="text-sm font-medium">
                        Vault Name
                    </label>
                    <p className="text-muted-foreground mt-1 mb-2 text-sm">
                        A friendly name to identify this vault.
                    </p>
                    <Input
                        id="vault-name"
                        value={vaultName}
                        onFocus={vaultNameEdit.begin}
                        onChange={(event) => {
                            const name = event.currentTarget.value;
                            typing.update(() => vaultNameEdit.update(name));
                        }}
                        onBlur={() => {
                            vaultNameEdit.commit();
                            typing.flush();
                        }}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") {
                                vaultNameEdit.commit();
                                event.currentTarget.blur();
                            } else if (event.key === "Escape") {
                                vaultNameEdit.cancel();
                                event.currentTarget.blur();
                            }
                        }}
                        placeholder="My Vault"
                        className="min-h-[44px] w-full max-w-xs"
                    />
                </div>
                <div>
                    <label htmlFor="default-currency" className="text-sm font-medium">
                        Default Currency
                    </label>
                    <p className="text-muted-foreground mt-1 mb-2 text-sm">
                        New accounts will use this currency by default. Existing accounts are not
                        affected.
                    </p>
                    <CurrencySelector
                        value={defaultCurrency}
                        onChange={setDefaultCurrency}
                        className="min-h-[44px] w-full max-w-xs"
                    />
                </div>
                <div>
                    <label htmlFor="date-format" className="text-sm font-medium">
                        Date Format
                    </label>
                    <p className="text-muted-foreground mt-1 mb-2 text-sm">
                        Automatic uses your browser language. This setting only affects how you
                        enter and see dates.
                    </p>
                    <DateFormatSelector
                        value={dateFormat}
                        onChange={setDateFormat}
                        disabled={pubkeyHash == null}
                        className="min-h-[44px] w-full max-w-xs"
                    />
                </div>
            </div>
        </div>
    );
}
