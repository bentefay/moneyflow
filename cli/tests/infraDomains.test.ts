import { describe, it, expect } from "vitest";

import {
    domainOwnershipSchema,
    domainRecordsSchema,
    domainContactStatusSchema
} from "../lib/infraDomains";

describe("domain inspection boundaries", () => {
    it("strips registrant email and deadlines from verification status", () => {
        const parsed = domainContactStatusSchema.safeParse({
            verified: false,
            email: "private-contact",
            verifyBy: 123
        });
        expect(parsed.success).toBe(true);
        if (parsed.success) expect(parsed.data).toEqual({ verified: false });
        expect(JSON.stringify(parsed)).not.toContain("private-contact");
    });
    it("strips owner contact information and unknown private fields", () => {
        const parsed = domainOwnershipSchema.safeParse({
            domain: {
                name: "moneythread.me",
                verified: true,
                creator: { email: "private-email" },
                transferCode: "private-code"
            }
        });
        expect(parsed.success).toBe(true);
        expect(JSON.stringify(parsed)).not.toContain("private-");
    });
    it("rejects an unrelated ownership response", () =>
        expect(domainOwnershipSchema.safeParse({ domain: { name: "other.me" } }).success).toBe(
            false
        ));
    it("withholds TXT contents while exposing routing records", () => {
        const parsed = domainRecordsSchema.safeParse({
            records: [
                { id: "txt", name: "_vercel", type: "TXT", value: "private-sentinel" },
                { id: "a", name: "", type: "A", value: "192.0.2.1" }
            ]
        });
        expect(parsed.success).toBe(true);
        expect(JSON.stringify(parsed)).not.toContain("private-sentinel");
        expect(JSON.stringify(parsed)).toContain("192.0.2.1");
    });
});
