import { afterEach, describe, expect, it, vi } from "vitest";

import { production } from "../../infra/production";
import {
    mergeReviewedPullRequest,
    releaseOriginPullRequest,
    releaseMoneythreadPullRequest,
    releaseProjectSchema,
    releasePullRequest
} from "../lib/infraRelease";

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

import { execCapture } from "../lib/exec";
import { resolveInfraSecrets } from "../lib/infra";
import { createInfrastructureRequest, summarizeInfrastructureCommand } from "../lib/infraRequest";
vi.mock("../lib/exec", () => ({ execCapture: vi.fn() }));
vi.mock("../lib/infra", () => ({ resolveInfraSecrets: vi.fn() }));

const reviewedHead = "a".repeat(40);
const pullRequest = (sha = reviewedHead, draft = true) => ({
    number: 77,
    node_id: "PR_test",
    state: "open",
    draft,
    merged: false,
    base: { ref: "main", repo: { full_name: "bentefay/moneythread" } },
    head: { sha, ref: "feat-production-deployment", repo: { full_name: "bentefay/moneythread" } }
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});
const response = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
describe("reviewed PR release", () => {
    it("refuses a different remote head before any write", async () => {
        const fetcher = vi.fn().mockResolvedValue(response(pullRequest("b".repeat(40))));
        vi.stubGlobal("fetch", fetcher);
        await expect(mergeReviewedPullRequest("synthetic-token", reviewedHead)).rejects.toThrow(
            "preflight"
        );
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: "GET", redirect: "error" });
    });
    it("marks draft ready and merges only the supplied reviewed SHA", async () => {
        const fetcher = vi
            .fn()
            .mockResolvedValueOnce(response(pullRequest()))
            .mockResolvedValueOnce(response({}))
            .mockResolvedValueOnce(
                response({
                    data: {
                        markPullRequestReadyForReview: {
                            pullRequest: { id: "PR_test", isDraft: false }
                        }
                    }
                })
            )
            .mockResolvedValueOnce(response(pullRequest(reviewedHead, false)))
            .mockResolvedValueOnce(response({ merged: true, sha: "c".repeat(40) }));
        vi.stubGlobal("fetch", fetcher);
        await expect(mergeReviewedPullRequest("synthetic-token", reviewedHead)).resolves.toBe(
            "c".repeat(40)
        );
        expect(fetcher).toHaveBeenCalledTimes(5);
        expect(fetcher.mock.calls[4]).toEqual([
            "https://api.github.com/repos/bentefay/moneythread/pulls/77/merge",
            expect.objectContaining({
                method: "PUT",
                body: JSON.stringify({ sha: reviewedHead, merge_method: "merge" })
            })
        ]);
    });
    it("refuses a head changed after metadata update", async () => {
        const fetcher = vi
            .fn()
            .mockResolvedValueOnce(response(pullRequest(reviewedHead, false)))
            .mockResolvedValueOnce(response({}))
            .mockResolvedValueOnce(response(pullRequest("b".repeat(40), false)));
        vi.stubGlobal("fetch", fetcher);
        await expect(mergeReviewedPullRequest("synthetic-token", reviewedHead)).rejects.toThrow(
            "preflight"
        );
        expect(fetcher).toHaveBeenCalledTimes(3);
    });
    it("rejects malformed JSON without including response contents", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response("private-sentinel", { status: 200 }))
        );
        await expect(mergeReviewedPullRequest("synthetic-token", reviewedHead)).rejects.toThrow(
            "GitHub release response invalid"
        );
    });
    it("rejects invalid SHA without network access", async () => {
        const fetcher = vi.fn();
        vi.stubGlobal("fetch", fetcher);
        await expect(mergeReviewedPullRequest("synthetic-token", "bad")).rejects.toThrow(
            "Invalid reviewed head"
        );
        expect(fetcher).not.toHaveBeenCalled();
    });
});

describe("release local and identity guards", () => {
    it.each(["base", "head", "repository"])("refuses altered %s identity", async (field) => {
        const candidate = pullRequest();
        const value =
            field === "base"
                ? { ...candidate, base: { ...candidate.base, ref: "other" } }
                : field === "head"
                  ? { ...candidate, head: { ...candidate.head, ref: "other" } }
                  : {
                        ...candidate,
                        head: { ...candidate.head, repo: { full_name: "other/repo" } }
                    };
        const fetcher = vi.fn().mockResolvedValue(response(value));
        vi.stubGlobal("fetch", fetcher);
        await expect(mergeReviewedPullRequest("synthetic", reviewedHead)).rejects.toThrow(
            "preflight"
        );
        expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it.each(["dirty", "head"])("refuses %s checkout before credentials", async (condition) => {
        vi.mocked(execCapture)
            .mockResolvedValueOnce({
                code: 0,
                stdout: condition === "head" ? "b".repeat(40) : reviewedHead,
                stderr: ""
            })
            .mockResolvedValueOnce({
                code: 0,
                stdout: condition === "dirty" ? " M file" : "",
                stderr: ""
            });
        const fetcher = vi.fn();
        vi.stubGlobal("fetch", fetcher);
        const request = createInfrastructureRequest(["release-pr", reviewedHead], {});
        if (request.kind !== "ready") throw new Error("test request");
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            expect(await releasePullRequest(request.request, reviewedHead)).toBe(1);
        } finally {
            error.mockRestore();
        }
        expect(resolveInfraSecrets).not.toHaveBeenCalled();
        expect(fetcher).not.toHaveBeenCalled();
    });
    it("displays only validated reviewed commit arguments", () => {
        expect(summarizeInfrastructureCommand(["release-pr", reviewedHead])).toBe(
            `run infra release-pr ${reviewedHead}`
        );
        expect(summarizeInfrastructureCommand(["release-pr", "private-value"])).not.toContain(
            "private-value"
        );
    });
});

describe.each([
    { branch: "fix-production-passkey-origin", release: releaseOriginPullRequest },
    { branch: "feat-moneythread-domain", release: releaseMoneythreadPullRequest }
])("fixed branch release $branch", ({ branch, release }) => {
    it("refuses changed remote branch before creating a PR", async () => {
        const fetcher = vi.fn().mockResolvedValue(response({ object: { sha: "b".repeat(40) } }));
        vi.stubGlobal("fetch", fetcher);
        await expect(release("synthetic", reviewedHead)).rejects.toThrow("reviewed head");
        expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it("creates only the fixed branch PR then uses guarded merge", async () => {
        const pr = {
            ...pullRequest(reviewedHead, false),
            number: 88,
            head: { ...pullRequest().head, ref: branch }
        };
        const fetcher = vi
            .fn()
            .mockResolvedValueOnce(response({ object: { sha: reviewedHead } }))
            .mockResolvedValueOnce(response([]))
            .mockResolvedValueOnce(response({ number: 88 }))
            .mockResolvedValueOnce(response(pr))
            .mockResolvedValueOnce(response({}))
            .mockResolvedValueOnce(response(pr))
            .mockResolvedValueOnce(response({ merged: true, sha: "c".repeat(40) }));
        vi.stubGlobal("fetch", fetcher);
        await expect(release("synthetic", reviewedHead)).resolves.toBe("c".repeat(40));
        expect(fetcher.mock.calls[2]?.[1].body).toContain(JSON.stringify(branch));
        expect(fetcher.mock.calls[6]?.[1].body).toBe(
            JSON.stringify({ sha: reviewedHead, merge_method: "merge" })
        );
    });
    it("refuses multiple existing PRs", async () => {
        const fetcher = vi
            .fn()
            .mockResolvedValueOnce(response({ object: { sha: reviewedHead } }))
            .mockResolvedValueOnce(response([{ number: 88 }, { number: 89 }]));
        vi.stubGlobal("fetch", fetcher);
        await expect(release("synthetic", reviewedHead)).rejects.toThrow("Unexpected release");
        expect(fetcher).toHaveBeenCalledTimes(2);
    });
});

it.each(["origin", "moneythread"] as const)(
    "refuses %s release on a different local branch before credentials",
    async (release) => {
        vi.mocked(execCapture)
            .mockResolvedValueOnce({ code: 0, stdout: reviewedHead, stderr: "" })
            .mockResolvedValueOnce({ code: 0, stdout: "", stderr: "" })
            .mockResolvedValueOnce({ code: 0, stdout: "other-branch", stderr: "" });
        const fetcher = vi.fn();
        vi.stubGlobal("fetch", fetcher);
        const request = createInfrastructureRequest([`release-${release}-pr`, reviewedHead], {});
        if (request.kind !== "ready") throw new Error("test request");
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            expect(await releasePullRequest(request.request, reviewedHead, release)).toBe(1);
        } finally {
            error.mockRestore();
        }
        expect(resolveInfraSecrets).not.toHaveBeenCalled();
        expect(fetcher).not.toHaveBeenCalled();
    }
);

it("reuses an existing MoneyThread draft and merges only the reviewed SHA", async () => {
    const pr = {
        ...pullRequest(),
        number: 99,
        head: { ...pullRequest().head, ref: "feat-moneythread-domain" }
    };
    const fetcher = vi
        .fn()
        .mockResolvedValueOnce(response({ object: { sha: reviewedHead } }))
        .mockResolvedValueOnce(response([{ number: 99 }]))
        .mockResolvedValueOnce(response(pr))
        .mockResolvedValueOnce(response({}))
        .mockResolvedValueOnce(
            response({
                data: {
                    markPullRequestReadyForReview: {
                        pullRequest: { id: "PR_test", isDraft: false }
                    }
                }
            })
        )
        .mockResolvedValueOnce(response({ ...pr, draft: false }))
        .mockResolvedValueOnce(response({ merged: true, sha: "c".repeat(40) }));
    vi.stubGlobal("fetch", fetcher);
    await expect(releaseMoneythreadPullRequest("synthetic", reviewedHead)).resolves.toBe(
        "c".repeat(40)
    );
    expect(fetcher.mock.calls[0]?.[0]).toBe(
        "https://api.github.com/repos/bentefay/moneythread/git/ref/heads/feat-moneythread-domain"
    );
    expect(fetcher.mock.calls[1]?.[0]).toBe(
        "https://api.github.com/repos/bentefay/moneythread/pulls?state=open&base=main&head=bentefay:feat-moneythread-domain"
    );
    expect(fetcher.mock.calls[6]).toEqual([
        "https://api.github.com/repos/bentefay/moneythread/pulls/99/merge",
        expect.objectContaining({
            method: "PUT",
            body: JSON.stringify({ sha: reviewedHead, merge_method: "merge" })
        })
    ]);
});

it("identifies MoneyThread release impact without displaying unvalidated arguments", () => {
    const request = createInfrastructureRequest(["release-moneythread-pr", reviewedHead], {});
    if (request.kind !== "ready") throw new Error("test request");
    expect(JSON.stringify(request.request)).toContain("fixed MoneyThread release branch PR");
    expect(summarizeInfrastructureCommand(["release-moneythread-pr", reviewedHead])).toBe(
        `run infra release-moneythread-pr ${reviewedHead}`
    );
    expect(
        summarizeInfrastructureCommand(["release-moneythread-pr", "private-value"])
    ).not.toContain("private-value");
});

it.each(["base", "head"])(
    "rejects the old repository identity in %s before writes",
    async (side) => {
        const candidate = pullRequest();
        const stale =
            side === "base"
                ? {
                      ...candidate,
                      base: { ...candidate.base, repo: { full_name: "bentefay/moneyflow" } }
                  }
                : {
                      ...candidate,
                      head: { ...candidate.head, repo: { full_name: "bentefay/moneyflow" } }
                  };
        const fetcher = vi.fn().mockResolvedValue(response(stale));
        vi.stubGlobal("fetch", fetcher);
        await expect(mergeReviewedPullRequest("synthetic", reviewedHead)).rejects.toThrow(
            "preflight"
        );
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(fetcher.mock.calls[0]).toEqual([
            "https://api.github.com/repos/bentefay/moneythread/pulls/77",
            expect.objectContaining({ method: "GET", redirect: "error" })
        ]);
    }
);
