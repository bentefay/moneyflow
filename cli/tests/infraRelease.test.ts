import { describe, expect, it } from "vitest";

import { production } from "../../infra/production";
import { releaseProjectSchema } from "../lib/infraRelease";

describe("release metadata boundaries", () => {
    it("strips variable values and unrelated deployment metadata", () => {
        const result = releaseProjectSchema.safeParse({
            id: production.vercelProjectId,
            env: [{ value: "private-value" }],
            targets: {
                production: {
                    id: "deployment",
                    url: "example.vercel.app",
                    readyState: "READY",
                    env: { secret: "private-value" },
                    meta: { private: "private-value", githubCommitSha: "a".repeat(40) }
                }
            }
        });
        expect(result.success).toBe(true);
        expect(JSON.stringify(result)).not.toContain("private-value");
    });
    it("rejects another project", () => {
        expect(releaseProjectSchema.safeParse({ id: "other" }).success).toBe(false);
    });
});
