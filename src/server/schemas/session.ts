import { z } from "zod";

import { encryptedVaultKeySchema, keyVersionSchema, vaultIdSchema } from "./vault";

const keyHash = z.string().regex(/^[a-f0-9]{64}$/);

export const delegateSessionInput = z.strictObject({
    vaultId: vaultIdSchema,
    keyVersion: keyVersionSchema.default(1),
    durationHours: z.literal([0, 12, 24, 168, 720]).default(12),
    sessionPubkeyHash: keyHash,
    encryptedVaultKey: encryptedVaultKeySchema
});

export const delegationRow = z.object({
    pubkey_hash: keyHash,
    vault_id: vaultIdSchema,
    encrypted_vault_key: encryptedVaultKeySchema
});

export const issuedDelegation = z.object({
    delegation_id: z.uuid(),
    expires_at: z.union([z.iso.datetime({ offset: true }), z.literal("infinity")])
});

export const revokeSessionInput = z.strictObject({ delegationId: z.uuid() });
