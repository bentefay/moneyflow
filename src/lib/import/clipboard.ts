import Papa from "papaparse";

import { detectHeaders, detectSeparator } from "./csv";
import { matchingRowWidths } from "./detection";
import { MAX_IMPORT_FILE_BYTES } from "./file-validation";

export function columnHeaders(rows: string[][], hasHeaders: boolean) {
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    return Array.from(
        { length: width },
        (_, index) => (hasHeaders && rows[0]?.[index]?.trim()) || `Column ${index + 1}`
    );
}

export function parseRawRows(content: string, separator = detectSeparator(content)) {
    const { data: rows, errors } = Papa.parse<string[]>(content, {
        delimiter: separator,
        skipEmptyLines: true
    });
    const hasHeaders = rows.length > 1 && detectHeaders(content, separator);
    return { rows, headers: columnHeaders(rows, hasHeaders), hasHeaders, errors };
}

export function parseClipboard(content: string) {
    if (!content.trim() || new Blob([content]).size > MAX_IMPORT_FILE_BYTES) return null;
    // Let Papa count fields outside quotes, including quoted newlines and embedded tabs.
    const sample = Papa.parse<string[]>(content, {
        preview: 10,
        delimitersToGuess: ["\t", ","],
        skipEmptyLines: true
    });
    // Spreadsheet copies can omit trailing empty cells. A header establishes the width.
    const parsed = parseRawRows(content, sample.meta.delimiter);
    const first = parsed.rows[0];
    if (
        parsed.errors.length ||
        !first ||
        first.length < 2 ||
        !matchingRowWidths(first, parsed.rows)
    )
        return null;
    return parsed;
}
