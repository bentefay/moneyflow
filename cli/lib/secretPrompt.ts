import { spawn } from "node:child_process";

/**
 * Asks the user for a secret in an ordinary desktop dialog (zenity). It works when `run` has no
 * terminal, as when an agent runs it, and the secret goes straight from the dialog into this
 * process: it is never echoed, logged or placed in an environment variable. Unlike GNOME's system
 * prompt, the dialog doesn't grab the screen, so the user can switch to 1Password to copy the value.
 */

export interface SecretPrompt {
    readonly title: string;
    readonly text: string;
}

export type SecretPromptResult =
    | { readonly kind: "entered"; readonly secret: string }
    | { readonly kind: "cancelled" }
    | { readonly kind: "failed"; readonly reason: string };

/** zenity's exit codes: 0 for OK, 1 for Cancel or closing the window, 5 for a timeout. */
export const interpretZenityResult = (
    exitCode: number | null,
    stdout: string
): SecretPromptResult => {
    if (exitCode === 1) return { kind: "cancelled" };
    if (exitCode === 5) return { kind: "failed", reason: "the dialog timed out" };
    if (exitCode !== 0) return { kind: "failed", reason: `zenity exited with ${exitCode}` };
    const secret = stdout.replace(/\r?\n$/, "").trim();
    return secret.length > 0
        ? { kind: "entered", secret }
        : { kind: "failed", reason: "nothing was entered" };
};

export const askForSecret = ({ title, text }: SecretPrompt): Promise<SecretPromptResult> =>
    new Promise((resolve) => {
        const child = spawn(
            "zenity",
            [
                "--entry",
                "--hide-text",
                `--title=${title}`,
                `--text=${escapeDialogText(text)}`,
                "--width=680"
            ],
            { stdio: ["ignore", "pipe", "ignore"] }
        );
        const chunks: Buffer[] = [];
        child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
        child.on("error", (error) => resolve({ kind: "failed", reason: error.message }));
        child.on("close", (code) =>
            resolve(interpretZenityResult(code, Buffer.concat(chunks).toString()))
        );
    });

// Entry dialogs do not offer --no-markup; escape all text before handing it to Pango.
export const escapeDialogText = (text: string): string =>
    text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
