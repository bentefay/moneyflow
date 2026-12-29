import { useCallback, useState } from "react";

/** Keep locally added rows in the draft's position until the list unmounts. */
export function useNewRowsFirst() {
    const [positions, setPositions] = useState<ReadonlyMap<string, number>>(() => new Map());
    const pin = useCallback((id: string) => {
        setPositions((previous) => new Map(previous).set(id, previous.size + 1));
    }, []);
    const orderRows = useCallback(
        <T extends { readonly id: string }>(sorted: readonly T[]): T[] => {
            // Stable sort preserves the list's normal order for all other rows.
            return [...sorted].sort(
                (left, right) => (positions.get(right.id) ?? 0) - (positions.get(left.id) ?? 0)
            );
        },
        [positions]
    );
    return { pin, orderRows };
}
