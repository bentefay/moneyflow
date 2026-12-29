import { LoroDoc } from "loro-crdt";

import { createEncryptedSnapshot } from "@/lib/crdt/snapshot";
import { saveLocalSnapshot } from "@/lib/sync/persistence";

/** An intentionally empty legacy vault still has an authenticated starting snapshot. */
export async function seedEmptyVault(vaultId: string, key = new Uint8Array(32)) {
    const snapshot = await createEncryptedSnapshot(new LoroDoc(), key, 1);
    await saveLocalSnapshot({
        vault_id: vaultId,
        encrypted_data: snapshot.encryptedData,
        version_vector: snapshot.metadata.versionVector
    });
}
