import { LoroDoc } from "loro-crdt";
import { expect, it } from "vitest";

import { operationRanges } from "@/lib/sync/operation-ranges";

it("includes only counters in the exported bytes, excluding observed peers and later edits", () => {
    const doc = new LoroDoc();
    doc.setPeerId("1");
    doc.getMap("values").set("dependency", 1);
    doc.commit();
    doc.setPeerId("2");
    doc.getMap("values").set("previous", 2);
    doc.commit();
    const from = doc.version();
    doc.getMap("values").set("included", 3);
    doc.commit();
    doc.setPeerId("3");
    doc.getText("note").insert(0, "abc");
    doc.commit();
    const update = doc.export({ mode: "update", from });
    doc.getText("note").insert(3, "def");
    doc.commit();
    expect(operationRanges(update).sort((a, b) => a.peerId.localeCompare(b.peerId))).toEqual([
        { peerId: "2", start: 1, end: 2 },
        { peerId: "3", start: 0, end: 3 }
    ]);
});
