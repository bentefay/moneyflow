/**
 * Ensure Default Vault
 *
 * Creates a default "My Vault" when a user has no vaults.
 * This ensures users never see an empty state after authentication.
 *
 * Called from:
 * - registerIdentity() in useIdentity hook (new user flow)
 * - unlock() in useIdentity hook (returning user edge case)
 */

import sodium from "libsodium-wrappers";
import { LoroDoc } from "loro-crdt";
import { Mirror } from "loro-mirror";

import { DEFAULT_VAULT_NAME, getDefaultVaultState } from "@/lib/crdt/defaults";
import { ensureMemberPerson } from "@/lib/crdt/person";
import { type VaultState, vaultSchema } from "@/lib/crdt/schema";
import { createEncryptedShallowSnapshot, createEncryptedUpdate } from "@/lib/crdt/snapshot";
import { generateVaultKey } from "@/lib/crypto/encryption";
import { initCrypto } from "@/lib/crypto/keypair";
import { wrapKey } from "@/lib/crypto/keywrap";
import { getSession } from "@/lib/crypto/session";
import { detectDefaultCurrency } from "@/lib/domain/detect-currency";
import type { OutgoingOperation } from "@/lib/sync/operation-ranges";

/**
 * Result of vault creation
 */
export interface EnsureVaultResult {
    /** The vault ID (either existing or newly created) */
    vaultId: string;
    /** The vault name */
    name: string;
    /** Whether a new vault was created */
    created: boolean;
    /** The vault encryption key (only for newly created vaults) */
    vaultKey?: Uint8Array;
}

/**
 * API functions needed by ensureDefaultVault
 */
export interface VaultApiMethods {
    /** List user's vaults */
    listVaults: () => Promise<{
        vaults: Array<{ id: string; role: string; encryptedVaultKey: string }>;
    }>;
    /** Create a new vault */
    createVault: (input: {
        genesis: OutgoingOperation;
        encryptedVaultKey: string;
        encPublicKey: string;
    }) => Promise<{ vaultId: string }>;
    /** Save a vault snapshot */
    saveSnapshot: (input: {
        vaultId: string;
        version: number;
        hlcTimestamp: string;
        encryptedData: string;
        versionVector: string;
    }) => Promise<{ snapshotId: string }>;
}

/**
 * Options for ensureDefaultVault
 */
export interface EnsureDefaultVaultOptions {
    /** API methods for vault operations */
    api: VaultApiMethods;
    /** Reopen this vault only if the identity still has access. */
    preferredVaultId?: string;
    /** Force creation even if user has vaults (for testing) */
    force?: boolean;
    /** Optional initial contents, applied only to a newly created vault before encryption. */
    initialize?: (state: VaultState) => void;
}

/**
 * Generates the HLC timestamp for sync operations.
 * Format: {unix_ms}:{counter}:{node_id}
 */
function generateHlcTimestamp(): string {
    const timestamp = Date.now();
    const counter = 0;
    const nodeId = crypto.randomUUID().slice(0, 8);
    return `${timestamp}:${counter}:${nodeId}`;
}

/**
 * Ensures the user has at least one vault.
 * If no vaults exist, creates a default "My Vault".
 *
 * This function:
 * 1. Lists the user's vaults via API
 * 2. If vaults exist, returns the first one
 * 3. If no vaults exist:
 *    a. Generates a new vault encryption key
 *    b. Initializes the complete document locally
 *    c. Creates the vault, owner and first encrypted operation together
 *    d. Caches a replaceable snapshot
 *    e. Returns the new vault info
 *
 * @param options - Configuration options including API methods
 * @returns The vault ID and whether it was newly created
 */
export async function ensureDefaultVault(
    options: EnsureDefaultVaultOptions
): Promise<EnsureVaultResult> {
    const { api, force = false } = options;
    await initCrypto();

    // Get session for encryption keys
    const session = getSession();
    if (!session) {
        throw new Error("No session - user must be authenticated");
    }

    // Check if user already has vaults
    if (!force) {
        const { vaults } = await api.listVaults();
        if (vaults.length > 0) {
            // User already has vaults, return the first one
            return {
                vaultId: vaults.find((v) => v.id === options.preferredVaultId)?.id ?? vaults[0].id,
                name: DEFAULT_VAULT_NAME, // We don't have the name from server
                created: false
            };
        }
    }

    // No vaults - create a default one
    // 1. Generate vault encryption key
    const vaultKey = await generateVaultKey();

    // 2. Wrap key for the user (wrap with own public key)
    const encPublicKey = sodium.from_base64(session.encPublicKey, sodium.base64_variants.ORIGINAL);
    const encSecretKey = sodium.from_base64(session.encSecretKey, sodium.base64_variants.ORIGINAL);
    const wrappedKey = await wrapKey(vaultKey, encPublicKey, encSecretKey).finally(() =>
        encSecretKey.fill(0)
    );

    // Detect user's preferred currency from their time zone, falling back to locale.
    // This is only a default - it is shown in vault settings and can be changed there.
    const detectedCurrency = detectDefaultCurrency();

    const doc = new LoroDoc();
    const defaultState = getDefaultVaultState({ defaultCurrency: detectedCurrency });

    // Link the seeded "Me" person to the owner (HS-012) so the default account's
    // ownership belongs to the owner's member-person from the start.
    ensureMemberPerson(defaultState, session.pubkeyHash, { adoptDefaultPerson: true });

    const mirror = new Mirror({
        doc,
        schema: vaultSchema,
        validateUpdates: true
    });

    // new Mirror({ initialState }) doesn't appear to sync to the doc, so we use setState
    mirror.setState(() => {
        return defaultState;
    });

    if (options.initialize) mirror.setState(options.initialize);

    // An update from the empty vector includes all Mirror initialization and seeded state.
    const initial = await createEncryptedUpdate(doc, vaultKey, 0);
    const { vaultId } = await api.createVault({
        encryptedVaultKey: sodium.to_base64(wrappedKey, sodium.base64_variants.ORIGINAL),
        encPublicKey: session.encPublicKey,
        genesis: {
            id: crypto.randomUUID(),
            encryptedData: initial.encryptedData,
            ranges: initial.ranges
        }
    });

    // The transaction above already committed. A cache failure must not trigger another creation.
    try {
        const snapshot = await createEncryptedShallowSnapshot(doc, vaultKey, 1);
        await api.saveSnapshot({
            vaultId,
            version: 1,
            hlcTimestamp: generateHlcTimestamp(),
            encryptedData: snapshot.encryptedData,
            versionVector: snapshot.metadata.versionVector
        });
    } catch {
        console.warn("Initial snapshot unavailable. The vault can load from its operation log.");
    }

    return {
        vaultId,
        name: DEFAULT_VAULT_NAME,
        created: true,
        vaultKey
    };
}

// Re-export setActiveVaultStorage from the provider for backwards compatibility
export { setActiveVaultStorage } from "@/components/providers/active-vault-provider";
