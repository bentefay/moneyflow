import { decodeImportBlobMeta } from "loro-crdt";

export interface OperationRange {
    peerId: string;
    start: number;
    /** First counter not included in this update. */
    end: number;
}

export interface OutgoingOperation {
    id: string;
    encryptedData: string;
    versionVector: string;
    ranges: OperationRange[];
}

/** Document vectors also include observed dependencies that aren't in this payload. */
export function operationRanges(update: Uint8Array): OperationRange[] {
    const { partialStartVersionVector, partialEndVersionVector } = decodeImportBlobMeta(
        update,
        true
    );
    try {
        const starts = partialStartVersionVector.toJSON();
        return Array.from(partialEndVersionVector.toJSON(), ([peerId, end]) => ({
            peerId,
            start: starts.get(peerId) ?? 0,
            end
        }));
    } finally {
        partialStartVersionVector.free();
        partialEndVersionVector.free();
    }
}
