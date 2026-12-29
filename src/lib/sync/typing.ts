import type { LoroDoc } from "loro-crdt";

import { bytesToBase64, decryptUpdate } from "@/lib/crdt/snapshot";
import { encryptForStorage } from "@/lib/crypto/encryption";

import { operationRanges } from "./operation-ranges";
import { claimTypingUploads, type LocalUpdate, type TypingReplacement } from "./persistence";

/** The IndexedDB queue is keyed by random UUID, not by causal order. */
function typingRuns(ops: LocalUpdate[], peer: string): LocalUpdate[][] {
    const candidates = ops
        .filter((op) => op.typing_group && op.ranges.length === 1 && op.ranges[0].peerId === peer)
        .sort((a, b) => a.ranges[0].start - b.ranges[0].start);
    const runs: LocalUpdate[][] = [];
    for (const op of candidates) {
        const run = runs.at(-1);
        const last = run?.at(-1);
        if (
            run &&
            last &&
            last.typing_group === op.typing_group &&
            last.key_version === op.key_version &&
            last.ranges[0].end === op.ranges[0].start
        ) {
            run.push(op);
        } else runs.push([op]);
    }
    return runs.filter((run) => run.length > 1);
}

/** Export exact local IDs only. A shallow Loro export can silently omit trimmed counters. */
async function compactRun(
    doc: LoroDoc,
    key: Uint8Array,
    originals: LocalUpdate[]
): Promise<TypingReplacement | undefined> {
    const peer = doc.peerIdStr;
    const { start } = originals[0].ranges[0];
    const { end } = originals[originals.length - 1].ranges[0];
    const exportSpan = (from: number, to: number) =>
        doc.export({
            mode: "updates-in-range",
            spans: [{ id: { peer, counter: from }, len: to - from }]
        });
    if (doc.isDetached() || doc.getPendingTxnLength()) return;
    const change = doc.getChangeAt({ peer, counter: start });
    if (change.counter + change.length < end) return;
    for (const op of originals) {
        const bytes = await decryptUpdate({ encryptedData: op.encrypted_data }, key);
        try {
            if (doc.getPendingTxnLength() || doc.isDetached()) return;
            const range = op.ranges[0];
            const slice = exportSpan(range.start, range.end);
            try {
                if (slice.length !== bytes.length || !bytes.every((byte, i) => byte === slice[i]))
                    return;
            } finally {
                slice.fill(0);
            }
        } finally {
            bytes.fill(0);
        }
    }

    const bytes = exportSpan(start, end);
    try {
        const ranges = operationRanges(bytes);
        if (
            ranges.length !== 1 ||
            ranges[0].peerId !== peer ||
            ranges[0].start !== start ||
            ranges[0].end !== end
        )
            return;
        const encryptedData = bytesToBase64(await encryptForStorage(bytes, key));
        if (
            encryptedData.length > 10 * 1024 * 1024 ||
            encryptedData.length >= originals.reduce((n, op) => n + op.encrypted_data.length, 0)
        )
            return;
        return { originals, encryptedData, ranges };
    } finally {
        bytes.fill(0);
    }
}

export async function prepareTypingUploads(
    doc: LoroDoc,
    vaultId: string,
    key: Uint8Array,
    keyVersion: number,
    ops: LocalUpdate[]
): Promise<LocalUpdate[]> {
    if (!ops.some((op) => op.typing_group)) return ops;
    const replacements: TypingReplacement[] = [];
    for (const run of typingRuns(ops, doc.peerIdStr)) {
        try {
            const replacement = await compactRun(doc, key, run);
            if (replacement) replacements.push(replacement);
        } catch {
            // Missing history or unsupported encoding: keep the exact original ciphertext.
        }
    }
    return claimTypingUploads(vaultId, keyVersion, ops, replacements);
}
