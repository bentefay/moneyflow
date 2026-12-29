import { spawn } from "node:child_process";
import { constants } from "node:os";
import path from "node:path";

import { localBinaryPath, repoRoot } from "./paths";

export type ExitCode = number;

export interface ExecOptions {
    readonly signal?: AbortSignal;
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string>>;
    /** Inherited variables the child must not see, such as credentials meant only for this process. */
    readonly removeVariables?: readonly string[];
    /** Keep sensitive tool diagnostics in memory instead of printing them. */
    readonly captureStderr?: boolean;
}

const signalExitCode = (signal: NodeJS.Signals | null): ExitCode =>
    signal == null ? 1 : 128 + constants.signals[signal];

const childEnvironment = (options: ExecOptions): NodeJS.ProcessEnv => {
    const removed = new Set(options.removeVariables ?? []);
    const inherited = Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !removed.has(name))
    );
    return {
        ...inherited,
        ...options.env,
        PATH: [localBinaryPath, process.env.PATH ?? ""].join(path.delimiter)
    };
};

const spawnTool = (
    command: string,
    args: readonly string[],
    options: ExecOptions,
    stdout: "inherit" | "pipe"
): Promise<{ readonly code: ExitCode; readonly stdout: string; readonly stderr: string }> =>
    new Promise((resolve, reject) => {
        const child = spawn(command, [...args], {
            cwd: options.cwd ?? repoRoot,
            env: childEnvironment(options),
            stdio: ["inherit", stdout, options.captureStderr ? "pipe" : "inherit"]
        });
        const chunks: Buffer[] = [];
        child.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk));
        const errorChunks: Buffer[] = [];
        child.stderr?.on("data", (chunk: Buffer) => errorChunks.push(chunk));

        // The terminal delivers Ctrl-C to the whole process group, so the child already has it.
        // Ignoring it here lets the child shut down cleanly and its exit code become ours.
        const ignoreInterrupt = () => {};
        const forwardTerminate = () => child.kill("SIGTERM");
        options.signal?.addEventListener("abort", forwardTerminate);
        if (options.signal?.aborted) forwardTerminate();
        process.on("SIGINT", ignoreInterrupt);
        process.on("SIGTERM", forwardTerminate);
        const detach = () => {
            options.signal?.removeEventListener("abort", forwardTerminate);
            process.off("SIGINT", ignoreInterrupt);
            process.off("SIGTERM", forwardTerminate);
        };

        child.on("error", (error) => {
            detach();
            reject(error);
        });
        child.on("exit", (code, signal) => {
            detach();
            resolve({
                code: code ?? signalExitCode(signal),
                stdout: Buffer.concat(chunks).toString("utf8"),
                stderr: Buffer.concat(errorChunks).toString("utf8")
            });
        });
    });

/**
 * Runs a tool with inherited stdio, preferring the repo's `node_modules/.bin`, and resolves with its
 * exit code. Arguments are an array and never pass through a shell, so they cannot split or inject.
 */
export const exec = async (
    command: string,
    args: readonly string[],
    options: ExecOptions = {}
): Promise<ExitCode> => (await spawnTool(command, args, options, "inherit")).code;

/** Like {@link exec}, but captures stdout instead of printing it. */
export const execCapture = (
    command: string,
    args: readonly string[],
    options: ExecOptions = {}
): Promise<{ readonly code: ExitCode; readonly stdout: string; readonly stderr: string }> =>
    spawnTool(command, args, options, "pipe");
