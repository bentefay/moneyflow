import { isLoopbackHost } from "../../src/lib/supabase/url";
import type { ExitCode } from "./exec";
import { exec } from "./exec";
import { resolveRealtimeJwtSecret } from "./realtimeJwtSecret";

export type NextSubcommand = "dev" | "build" | "start";

/**
 * The servers sign Realtime tokens, so they need the secret; without it the app still starts but
 * every vault fails to load, which is worth a loud warning rather than a refusal to start.
 */
const serverEnvironment = (): Readonly<Record<string, string>> => {
    const resolved = resolveRealtimeJwtSecret();
    if (resolved.ok) return { SUPABASE_JWT_SECRET: resolved.secret };
    console.warn(
        `\u001b[33m⚠ SUPABASE_JWT_SECRET is unavailable because ${resolved.reason}. ` +
            "Vaults will fail to load until `run db start` has run.\u001b[0m"
    );
    return {};
};

/** A local identity library must never be served by a network-facing Next listener. */
export function devListener(args: readonly string[]) {
    const hosts = args.flatMap((arg, i) => {
        if (arg === "--hostname" || arg === "-H") return [args[i + 1] ?? ""];
        if (arg.startsWith("--hostname=")) return [arg.slice("--hostname=".length)];
        if (arg.startsWith("-H")) return [arg.slice(2)];
        return [];
    });
    return {
        args: hosts.length ? args : [...args, "--hostname", "localhost"],
        local: hosts.every(isLoopbackHost) && !args.includes("--")
    };
}

export function startDevelopment(args: readonly string[], signal?: AbortSignal) {
    const listener = devListener(args);
    return exec("next", ["dev", "--turbopack", ...listener.args], {
        signal,
        env: { ...serverEnvironment(), MONEYTAG_DEV_LOOPBACK: listener.local ? "1" : "0" }
    });
}

export async function runNext(
    subcommand: NextSubcommand,
    args: readonly string[]
): Promise<ExitCode> {
    if (subcommand === "dev") {
        if (args[0] === "seed" || args[0] === "identity")
            return (await import("./development")).runDevelopmentCommand(args);
        return startDevelopment(args);
    }
    return exec("next", [subcommand, ...args], {
        env: subcommand === "build" ? {} : serverEnvironment()
    });
}
