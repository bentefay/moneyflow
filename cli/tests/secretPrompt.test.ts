import { describe, expect, it } from "vitest";

import { interpretZenityResult } from "../lib/secretPrompt";

describe("interpretZenityResult", () => {
    it.each([
        {
            name: "an entered value, dropping the trailing newline",
            exitCode: 0,
            stdout: "ops_abc\n",
            expected: { kind: "entered", secret: "ops_abc" }
        },
        {
            name: "surrounding whitespace from a paste",
            exitCode: 0,
            stdout: "  ops_abc \n",
            expected: { kind: "entered", secret: "ops_abc" }
        },
        { name: "Cancel", exitCode: 1, stdout: "", expected: { kind: "cancelled" } },
        {
            name: "a timeout",
            exitCode: 5,
            stdout: "",
            expected: { kind: "failed", reason: "the dialog timed out" }
        },
        {
            name: "OK with nothing entered",
            exitCode: 0,
            stdout: "\n",
            expected: { kind: "failed", reason: "nothing was entered" }
        },
        {
            name: "zenity failing to start a dialog",
            exitCode: 255,
            stdout: "",
            expected: { kind: "failed", reason: "zenity exited with 255" }
        },
        {
            name: "zenity being killed",
            exitCode: null,
            stdout: "",
            expected: { kind: "failed", reason: "zenity exited with null" }
        }
    ])("reads $name", ({ exitCode, stdout, expected }) => {
        expect(interpretZenityResult(exitCode, stdout)).toEqual(expected);
    });
});
