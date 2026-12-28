import { describe, expect, it } from "vitest";

import { parseProgramSecrets } from "../../infra/secrets";

const complete = {
    githubToken: "github",
    vercelApiToken: "vercel",
    supabaseAccessToken: "supabase",
    supabaseDatabasePassword: "password"
};

describe("parseProgramSecrets", () => {
    it("accepts every program secret", () => {
        expect(parseProgramSecrets(JSON.stringify(complete))).toEqual({
            kind: "ok",
            secrets: complete
        });
    });

    it.each([
        { name: "invalid JSON", contents: "{", reason: "the secrets file is not a JSON object" },
        { name: "an array", contents: "[]", reason: "the secrets file is not a JSON object" },
        {
            name: "a missing secret",
            contents: JSON.stringify({ ...complete, vercelApiToken: undefined }),
            reason: "missing or empty: vercelApiToken"
        },
        {
            name: "empty and non-string secrets",
            contents: JSON.stringify({ ...complete, githubToken: "", supabaseAccessToken: 1 }),
            reason: "missing or empty: githubToken, supabaseAccessToken"
        }
    ])("rejects $name without echoing any value", ({ contents, reason }) => {
        const parsed = parseProgramSecrets(contents);
        expect(parsed).toEqual({ kind: "invalid", reason });
        expect(JSON.stringify(parsed)).not.toContain("password");
    });
});
