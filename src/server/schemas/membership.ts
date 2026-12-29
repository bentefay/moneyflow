/**
 * Membership Zod Schemas
 *
 * Input/output schemas for vault membership management procedures.
 *
 * Memberships track who has access to a vault and store:
 * - encrypted_vault_key: The vault key wrapped for this member's X25519 key
 * - enc_public_key: Member's X25519 public key for re-keying operations
 * - role: "owner" or "member"
 */

import { z } from "zod";

import {
    encPublicKeySchema,
    encryptedVaultKeySchema,
    vaultIdSchema,
    keyVersionSchema,
    vaultRoleSchema
} from "./vault";

// ============================================================================
// Member Schema
// ============================================================================

/**
 * Vault member details
 */
export const memberSchema = z.object({
    /** User's pubkey hash (opaque identifier) */
    pubkeyHash: z.string().regex(/^[a-f0-9]{64}$/),
    /** Role in the vault */
    role: vaultRoleSchema,
    /** X25519 public key for re-keying (needed when removing other members) */
    encPublicKey: encPublicKeySchema.nullable(),
    /** When this member joined */
    createdAt: z.string()
});

export type Member = z.infer<typeof memberSchema>;

// ============================================================================
// Membership List
// ============================================================================

/**
 * List all members of a vault.
 */
export const membershipListInput = z.object({
    vaultId: vaultIdSchema
});

export type MembershipListInput = z.infer<typeof membershipListInput>;

export const membershipListOutput = z.object({
    members: z.array(memberSchema)
});

export type MembershipListOutput = z.infer<typeof membershipListOutput>;

// ============================================================================
// Membership Remove
// ============================================================================

export const membershipRekeyInput = z.object({
    vaultId: vaultIdSchema,
    /** New wrapped vault keys for each remaining member */
    memberKeys: z
        .array(
            z.object({
                pubkeyHash: z.string().regex(/^[a-f0-9]{64}$/),
                encryptedVaultKey: encryptedVaultKeySchema
            })
        )
        .min(1)
        .superRefine((memberKeys, context) => {
            const uniqueHashes = new Set(memberKeys.map((memberKey) => memberKey.pubkeyHash));
            if (uniqueHashes.size !== memberKeys.length) {
                context.addIssue({ code: "custom", message: "Member keys must be unique" });
            }
        })
});

export type MembershipRekeyInput = z.infer<typeof membershipRekeyInput>;

/** A removal must carry the complete replacement roster and encrypted history link. */
export const membershipRemoveInput = membershipRekeyInput.extend({
    pubkeyHash: z.string().regex(/^[a-f0-9]{64}$/),
    expectedKeyVersion: keyVersionSchema,
    encryptedPreviousVaultKey: encryptedVaultKeySchema
});
export type MembershipRemoveInput = z.infer<typeof membershipRemoveInput>;
export const membershipRemoveOutput = z.object({
    success: z.boolean(),
    keyVersion: keyVersionSchema
});
export type MembershipRemoveOutput = z.infer<typeof membershipRemoveOutput>;
