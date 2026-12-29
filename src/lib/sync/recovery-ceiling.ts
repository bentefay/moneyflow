import { decodeImportBlobMeta, type LoroDoc, VersionVector } from "loro-crdt";

import { base64ToBytes, bytesToBase64 } from "@/lib/crdt/snapshot";

/**
 * A single change has one causal base. Partial update vectors alone omit other
 * peers, so they cannot be used as a ceiling. Never infer it from the live tip.
 */
export function recoveryCeiling(
    doc: LoroDoc,
    update: Uint8Array,
    queuedCeiling?: string
): string | undefined {
    const { mode, changeNum, startFrontiers, partialStartVersionVector, partialEndVersionVector } =
        decodeImportBlobMeta(update, true);
    try {
        if (mode !== "update" || changeNum !== 1 || !startFrontiers.length) return;
        const ends = partialEndVersionVector.toJSON();
        if (ends.size !== 1) return;
        const [[peer]] = ends;
        const start = partialStartVersionVector.get(peer) ?? 0;
        let ceiling: VersionVector;
        try {
            ceiling = doc.frontiersToVV(startFrontiers);
        } catch {
            // Only the first queued change can have a locally recorded base.
            if (!queuedCeiling) return;
            const encoded = base64ToBytes(queuedCeiling);
            ceiling = VersionVector.decode(encoded);
            if (ceiling.encode().length !== encoded.length) {
                ceiling.free();
                return;
            }
        }
        try {
            if ((ceiling.get(peer) ?? 0) !== start) return;
            if (!startFrontiers.every(({ peer, counter }) => ceiling.get(peer) === counter + 1))
                return;
            // Loro may include zero counters for peers first seen at a shallow root.
            for (const [id, count] of ceiling.toJSON()) {
                if (count === 0) ceiling.remove(id);
            }
            return bytesToBase64(ceiling.encode());
        } finally {
            ceiling.free();
        }
    } finally {
        partialStartVersionVector.free();
        partialEndVersionVector.free();
    }
}
