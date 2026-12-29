import { describe, expect, it } from "vitest";

import { developmentCommand } from "../lib/development";
import { devListener } from "../lib/next";

describe("development commands", () => {
    it("keeps large fixtures opt-in even for reset", () => {
        for (const args of [
            ["seed", "all"],
            ["seed", "all", "--reset"]
        ]) {
            const parsed = developmentCommand(args);
            if (parsed?.kind !== "seed") throw new Error("Expected seed command");
            expect(parsed.selected.map((item) => item.id)).toEqual([
                "fresh",
                "personal",
                "household",
                "complex",
                "automation",
                "raw"
            ]);
            expect(parsed.reset).toBe(args.length === 3);
        }
        expect(developmentCommand(["seed", "large"])).toMatchObject({
            selected: [{ id: "large" }]
        });
    });
    it("lists and opens stored identities by ID", () => {
        expect(developmentCommand(["identity", "open", "household/alex"])).toEqual({
            kind: "open",
            id: "household/alex"
        });
        expect(developmentCommand(["identity", "list"])).toEqual({ kind: "identities" });
        expect(developmentCommand(["seed", "list"])).toEqual({ kind: "scenarios" });
    });
    it("rejects unknown scenarios, flags and partial resets", () => {
        for (const args of [
            ["seed"],
            ["seed", "unknown"],
            ["seed", "all", "--force"],
            ["seed", "list", "--reset"],
            ["identity", "open"]
        ])
            expect(developmentCommand(args)).toBeNull();
    });
    it("restricts the library to a local listener", () => {
        expect(devListener(["-p", "3100"])).toEqual({
            args: ["-p", "3100", "--hostname", "localhost"],
            local: true
        });
        expect(devListener(["-H", "127.0.0.1"]).local).toBe(true);
        for (const args of [
            ["--hostname", "0.0.0.0"],
            ["--hostname=example.com"],
            ["-H0.0.0.0"],
            ["-H", "localhost", "-H", "::"]
        ])
            expect(devListener(args).local).toBe(false);
    });
});
