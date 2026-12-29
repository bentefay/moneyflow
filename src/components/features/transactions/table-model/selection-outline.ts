/**
 * Geometry for the single outline drawn around each selected rectangle.
 *
 * Painting a border on every selected cell doubles the line wherever two selected cells meet, and a
 * cell cannot paint across its neighbour's grid line, so the outline is drawn once per rectangle
 * over the rows and centred on the grid lines instead. Rows have one fixed height, so a rectangle's
 * vertical extent follows from matching-order indexes alone and stays right for rows that are not
 * mounted; horizontal edges come from the always-rendered header cells.
 */

/** A positive selection rectangle in the table's display order, as TanStack resolves it. */
export interface DisplaySelectionBound {
    readonly minRowIndex: number;
    readonly maxRowIndex: number;
    readonly minColumnIndex: number;
    readonly maxColumnIndex: number;
}

/** One rectangle to outline: matching-order rows and display-order columns, all inclusive. */
export interface SelectionOutlineRect {
    readonly firstRow: number;
    readonly lastRow: number;
    readonly firstColumn: number;
    readonly lastColumn: number;
}

/** A column's left and right box edges, in the overlay's coordinate space. */
export interface ColumnEdges {
    readonly left: number;
    readonly right: number;
}

export interface SelectionOutlineBox {
    readonly top: number;
    readonly left: number;
    readonly width: number;
    readonly height: number;
}

/**
 * Maps resolved display-order bounds to matching-order rows. The held window is contiguous apart
 * from pinned rows, which are never logical neighbours, so a rectangle spans every matching row
 * between its two corner rows whether or not those rows are held.
 */
export function selectionOutlineRects(
    bounds: readonly DisplaySelectionBound[],
    matchingIndexAt: (displayIndex: number) => number | undefined
): readonly SelectionOutlineRect[] {
    return bounds.flatMap((bound) => {
        const first = matchingIndexAt(bound.minRowIndex);
        const last = matchingIndexAt(bound.maxRowIndex);
        if (first == null || last == null) return [];
        return [
            {
                firstRow: Math.min(first, last),
                lastRow: Math.max(first, last),
                firstColumn: bound.minColumnIndex,
                lastColumn: bound.maxColumnIndex
            }
        ];
    });
}

/** Use the cell bounds so an inset outline stays visible beside the sticky header. */
export function selectionOutlineBox(
    rect: SelectionOutlineRect,
    columns: ReadonlyMap<number, ColumnEdges>,
    rowHeight: number
): SelectionOutlineBox | null {
    const firstColumn = columns.get(rect.firstColumn);
    const lastColumn = columns.get(rect.lastColumn);
    if (firstColumn == null || lastColumn == null) return null;
    return {
        top: rect.firstRow * rowHeight,
        left: firstColumn.left,
        width: lastColumn.right - firstColumn.left,
        height: (rect.lastRow - rect.firstRow + 1) * rowHeight
    };
}
