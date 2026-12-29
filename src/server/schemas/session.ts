import { z } from "zod";

import { encryptedVaultKeySchema, keyVersionSchema, vaultIdSchema } from "./vault";

const keyHash = z.string().regex(/^[a-f0-9]{64}$/);

export const delegateSessionInput = z.strictObject({
    vaultId: vaultIdSchema,
    keyVersion: keyVersionSchema.default(1),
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
    expires_at: z.iso.datetime({ offset: true })
});

export const revokeSessionInput = z.strictObject({ delegationId: z.uuid() });
