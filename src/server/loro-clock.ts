import { VersionVector } from "loro-crdt";

// Decode the requesting document once. An uncertain clock must never suppress an edit.
export function readClock(encoded: string): Record<string, number> {
    const bytes = Buffer.from(encoded, "base64");
    if (!bytes.length || bytes.toString("base64") !== encoded) return {};
    try {
        const vector = VersionVector.decode(bytes);
        try {
            const clock = vector.toJSON();
            if (
                vector.encode().length !== bytes.length ||
                Array.from(clock.values()).some((counter) => counter <= 0)
            )
                return {};
            // Peer IDs are unsigned 64-bit integers. Preserve their decimal spelling through JSON.
            return Object.fromEntries(clock);
        } finally {
            vector.free();
        }
    } catch {
        return {};
    }
}
