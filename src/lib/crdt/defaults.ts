/**
 * Vault Default Initialization
 *
 * Provides functions to initialize a new vault with default entities:
 * - Default account: "Default" (user can rename/edit later)
 * - Default statuses: "For Review", "Paid" (with "Treat as Paid" behavior)
 *
 * This is called when creating a new vault to ensure users never see an empty state.
 */

import { asMinorUnits } from "@/lib/domain/currency";
import { asPercentage } from "@/types";

import type { AccountInput, PersonInput, StatusInput, VaultInput } from "./schema";

// ============================================================================
// GLOBAL DEFAULTS - Single source of truth for default values
// ============================================================================

/**
 * Default currency code (ISO 4217)
 */
export const DEFAULT_CURRENCY = "USD";

/**
 * Default vault name for new vaults
 */
export const DEFAULT_VAULT_NAME = "My Vault";

/**
 * Default automation creation preference
 */
export const DEFAULT_AUTOMATION_CREATION_PREFERENCE = "manual" as const;

/**
 * Default account type
 */
export const DEFAULT_ACCOUNT_TYPE = "checking" as const;

/**
 * Default automation order (for sorting)
 */
export const DEFAULT_AUTOMATION_ORDER = 0;

// ============================================================================
// ENTITY DEFAULTS
// ============================================================================

/**
 * Default person ID (stable for reference in code)
 */
export const DEFAULT_PERSON_ID = "person-default-me";

/**
 * Default person for a new vault.
 *
 * Every new vault starts with a "Me" person so the default account
 * can have valid 100% ownership.
 */
export const DEFAULT_PERSON: PersonInput = {
    id: DEFAULT_PERSON_ID,
    name: "Me",
    linkedUserId: undefined,
    deletedAt: undefined
};

/**
 * Default account ID (stable for reference in code)
 */
export const DEFAULT_ACCOUNT_ID = "account-default";

/**
 * Default account for a new vault.
 *
 * Users can rename or edit this account later.
 * It serves as a starting point so new vaults aren't empty.
 * Currency is undefined to inherit from vault default.
 * Ownership is assigned to the default "Me" person.
 */
export const DEFAULT_ACCOUNT: AccountInput = {
    id: DEFAULT_ACCOUNT_ID,
    name: "Default",
    accountNumber: undefined,
    currency: undefined,
    accountType: DEFAULT_ACCOUNT_TYPE,
    balance: asMinorUnits(0),
    ownerships: { [DEFAULT_PERSON_ID]: asPercentage(100) }, // Me owns 100%
    deletedAt: undefined
};

/**
 * Default status IDs (stable for reference in code)
 */
export const DEFAULT_STATUS_IDS = {
    FOR_REVIEW: "status-for-review",
    PAID: "status-paid"
} as const;

/**
 * Default statuses for a new vault.
 *
 * - "For Review": No behavior, transactions pending review
 * - "Paid": Has "treatAsPaid" behavior, included in settlement calculations
 *
 * Note: undefined behavior means "no special behavior"
 * Note: undefined deletedAt means "not deleted"
 */
export const DEFAULT_STATUSES: Record<string, StatusInput> = {
    [DEFAULT_STATUS_IDS.FOR_REVIEW]: {
        id: DEFAULT_STATUS_IDS.FOR_REVIEW,
        name: "For Review",
        behavior: undefined,
        isDefault: true,
        deletedAt: undefined
    },
    [DEFAULT_STATUS_IDS.PAID]: {
        id: DEFAULT_STATUS_IDS.PAID,
        name: "Paid",
        behavior: "treatAsPaid",
        isDefault: true,
        deletedAt: undefined
    }
};

/**
 * Options for creating default vault state.
 */
export interface DefaultVaultStateOptions {
    /**
     * Default currency for the vault.
     * If not provided, defaults to "USD".
     * Use detectDefaultCurrency() to infer from the user's time zone, falling
     * back to their browser locale.
     */
    defaultCurrency?: string;
}

/**
 * Returns the default initial state for a new vault.
 *
 * Includes:
 * - Default statuses ("For Review", "Paid")
 * - Empty collections for all other entities
 * - Default preferences
 *
 * @param options - Optional configuration for vault defaults
 */
export function getDefaultVaultState(options?: DefaultVaultStateOptions): VaultInput {
    const currency = options?.defaultCurrency ?? DEFAULT_CURRENCY;

    return {
        people: { [DEFAULT_PERSON_ID]: { ...DEFAULT_PERSON } },
        accounts: { [DEFAULT_ACCOUNT_ID]: { ...DEFAULT_ACCOUNT } },
        tags: {},
        descriptionAliases: {},
        statuses: { ...DEFAULT_STATUSES },
        transactions: {},
        imports: {},
        importTemplates: {},
        automations: {},
        automationApplications: {},
        fieldRules: {},
        userAutomationPreferences: {},
        userDisplayPreferences: {},
        preferences: {
            name: DEFAULT_VAULT_NAME,
            automationCreationPreference: DEFAULT_AUTOMATION_CREATION_PREFERENCE,
            defaultCurrency: currency,
            lastPaste: undefined,
            automationRulesMigrationVersion: 0
        }
    };
}

/**
 * Initializes a vault draft with default entities.
 *
 * Call this within a setState() mutation to add defaults to a new vault:
 *
 * ```ts
 * mirror.setState((draft) => {
 *   initializeVaultDefaults(draft);
 * });
 * ```
 *
 * @param draft - The vault draft to initialize (from loro-mirror setState)
 * @param options - Optional configuration for vault defaults
 */
export function initializeVaultDefaults(
    draft: VaultInput,
    options?: DefaultVaultStateOptions
): void {
    const currency = options?.defaultCurrency ?? DEFAULT_CURRENCY;

    // Add default person if it doesn't exist
    if (!draft.people[DEFAULT_PERSON_ID]) {
        draft.people[DEFAULT_PERSON_ID] = { ...DEFAULT_PERSON };
    }

    // Add default account if it doesn't exist
    if (!draft.accounts[DEFAULT_ACCOUNT_ID]) {
        draft.accounts[DEFAULT_ACCOUNT_ID] = { ...DEFAULT_ACCOUNT };
    }

    // Add default statuses if they don't exist
    for (const [id, status] of Object.entries(DEFAULT_STATUSES)) {
        if (!draft.statuses[id]) {
            draft.statuses[id] = status;
        }
    }

    // Ensure preferences exist with defaults
    if (!draft.preferences) {
        draft.preferences = {
            name: DEFAULT_VAULT_NAME,
            automationCreationPreference: DEFAULT_AUTOMATION_CREATION_PREFERENCE,
            defaultCurrency: currency,
            lastPaste: undefined,
            automationRulesMigrationVersion: 0
        };
    }
}

/**
 * Checks if a vault has been initialized with defaults.
 *
 * @param state - The vault state to check
 * @returns true if default account and statuses exist
 */
export function hasVaultDefaults(state: {
    accounts: Record<string, unknown>;
    statuses: Record<string, unknown>;
}): boolean {
    return (
        DEFAULT_ACCOUNT_ID in state.accounts &&
        DEFAULT_STATUS_IDS.FOR_REVIEW in state.statuses &&
        DEFAULT_STATUS_IDS.PAID in state.statuses
    );
}
