import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import type { Page, Request, WebSocket } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { computePubkeyHash } from "@/lib/crypto/identity";
import {
    base64ToPrivateKey,
    deriveKeysFromSeed,
    initCrypto,
    publicKeyToBase64
} from "@/lib/crypto/keypair";
import { unwrapKeyFromBase64, wrapKeyToBase64 } from "@/lib/crypto/keywrap";
import { mnemonicToMasterSeed } from "@/lib/crypto/seed";

import { localDatabaseContainer } from "../../local-project";
import { fixturePhrase } from "./auth";
import { reloadPage } from "./persistence";

interface BrowserIdentitySession {
    pubkeyHash: string;
    encPublicKey: string;
    encSecretKey: string;
}

type RealtimePurpose = "sync" | "presence";
type RealtimeProcedure = "authorize" | "revoke";

export interface RealtimeLifecycleCounts {
    authorize: Record<RealtimePurpose, number>;
    revoke: Record<RealtimePurpose, number>;
}

export interface RealtimeGrantCounts {
    total: number;
    live: number;
    revoked: number;
    expiredUnrevoked: number;
}

export interface RealtimeFrameCounts {
    postgresChanges: number;
    postgresChangeJoins: number;
    postgresChangeBindings: number;
}

export interface RealtimeSubscriptionCounts {
    total: number;
    authenticated: number;
    liveExactGrant: number;
}

export interface RealtimeRuntimeProblemCounts {
    consoleErrors: number;
    nonTransportProblems: number;
    pageErrors: number;
    transportProblems: number;
}

export type RealtimeCatchUpEvent = "completed" | "failed" | "requested";

export interface RealtimeCatchUpCounts {
    completed: number;
    events: readonly RealtimeCatchUpEvent[];
    failed: number;
    inFlight: number;
    requested: number;
}

export interface LivePushSuppression {
    /** Starts dropping server-to-page `vault_updates` pushes while leaving the channel joined. */
    start(): void;
    /** Number of pushes withheld so far, proving the update really was missed. */
    suppressedCount(): number;
}

export type RealtimeGrantAggregates = Record<RealtimePurpose, RealtimeGrantCounts>;

function emptyLifecycleCounts(): RealtimeLifecycleCounts {
    return {
        authorize: { sync: 0, presence: 0 },
        revoke: { sync: 0, presence: 0 }
    };
}

function readRealtimePurpose(body: string | null): RealtimePurpose | null {
    if (body?.includes('"purpose":"sync"')) return "sync";
    if (body?.includes('"purpose":"presence"')) return "presence";
    return null;
}

/**
 * Records only procedure/purpose aggregates. Signed bodies, vaults and identities stay in memory
 * and never enter returned diagnostics or Playwright artifacts.
 */
export function observeRealtimeLifecycle(page: Page): {
    snapshot: () => RealtimeLifecycleCounts;
    stop: () => void;
} {
    const counts = emptyLifecycleCounts();
    const listener = (request: Request) => {
        const match = request.url().match(/\/api\/trpc\/realtime\.(authorize|revoke)(?:\?|$)/);
        const procedure = match?.[1] as RealtimeProcedure | undefined;
        const purpose = readRealtimePurpose(request.postData());
        if (procedure && purpose) counts[procedure][purpose] += 1;
    };
    page.on("request", listener);

    return {
        snapshot: () => ({
            authorize: { ...counts.authorize },
            revoke: { ...counts.revoke }
        }),
        stop: () => page.off("request", listener)
    };
}

function isSyncGetUpdatesRequest(request: Request): boolean {
    return /\/api\/trpc\/sync\.getUpdates(?:\?|$)/.test(request.url());
}

/** Records only aggregate request lifecycle counts for durable sync catch-up. */
export function observeRealtimeCatchUp(page: Page): {
    snapshot: () => RealtimeCatchUpCounts;
    stop: () => void;
} {
    let requested = 0;
    let completed = 0;
    let failed = 0;
    const events: RealtimeCatchUpEvent[] = [];
    const activeRequests = new Set<Request>();
    const requestListener = (request: Request) => {
        if (!isSyncGetUpdatesRequest(request)) return;
        requested += 1;
        events.push("requested");
        activeRequests.add(request);
    };
    const finishedListener = (request: Request) => {
        if (!activeRequests.delete(request)) return;
        completed += 1;
        events.push("completed");
    };
    const failedListener = (request: Request) => {
        if (!activeRequests.delete(request)) return;
        failed += 1;
        events.push("failed");
    };
    page.on("request", requestListener);
    page.on("requestfinished", finishedListener);
    page.on("requestfailed", failedListener);

    return {
        snapshot: () => ({
            completed,
            events: [...events],
            failed,
            inFlight: activeRequests.size,
            requested
        }),
        stop: () => {
            page.off("request", requestListener);
            page.off("requestfinished", finishedListener);
            page.off("requestfailed", failedListener);
            activeRequests.clear();
        }
    };
}

/** Records only aggregate event kinds from incoming Realtime frames, never frame payloads. */
export function observeRealtimeFrames(page: Page): {
    snapshot: () => RealtimeFrameCounts;
    stop: () => void;
} {
    let postgresChanges = 0;
    let postgresChangeJoins = 0;
    let postgresChangeBindings = 0;
    const socketListeners = new Map<
        WebSocket,
        {
            received: (event: { payload: string | Buffer }) => void;
            sent: (event: { payload: string | Buffer }) => void;
        }
    >();
    const socketListener = (socket: WebSocket) => {
        if (!socket.url().includes("/realtime/v1/websocket")) return;
        const readFrame = (payload: string | Buffer): unknown =>
            JSON.parse(typeof payload === "string" ? payload : payload.toString("utf8"));
        const readEvent = (frame: unknown): unknown =>
            Array.isArray(frame) ? frame[3] : isUnknownRecord(frame) ? frame.event : null;
        const received = ({ payload }: { payload: string | Buffer }) => {
            try {
                if (readEvent(readFrame(payload)) === "postgres_changes") postgresChanges += 1;
            } catch {
                // Binary/non-JSON frames have no event kind to aggregate.
            }
        };
        const sent = ({ payload }: { payload: string | Buffer }) => {
            try {
                const frame = readFrame(payload);
                if (readEvent(frame) !== "phx_join") return;
                const joinPayload = Array.isArray(frame)
                    ? frame[4]
                    : isUnknownRecord(frame)
                      ? frame.payload
                      : null;
                if (!isUnknownRecord(joinPayload) || !isUnknownRecord(joinPayload.config)) return;
                const bindings = joinPayload.config.postgres_changes;
                if (!Array.isArray(bindings)) return;
                postgresChangeJoins += 1;
                postgresChangeBindings += bindings.length;
            } catch {
                // Binary/non-JSON frames have no join configuration to aggregate.
            }
        };
        socketListeners.set(socket, { received, sent });
        socket.on("framereceived", received);
        socket.on("framesent", sent);
    };
    page.on("websocket", socketListener);

    return {
        snapshot: () => ({ postgresChanges, postgresChangeJoins, postgresChangeBindings }),
        stop: () => {
            page.off("websocket", socketListener);
            for (const [socket, listeners] of socketListeners) {
                socket.off("framereceived", listeners.received);
                socket.off("framesent", listeners.sent);
            }
            socketListeners.clear();
        }
    };
}

function isTransportProblem(problem: string): boolean {
    return /websocket|realtime|presence|fetch|network|disconnected|connection|Failed to (load|fetch)/i.test(
        problem
    );
}

/** Collects runtime errors while exposing only aggregate counts to serialised evidence. */
export function observeRealtimeRuntimeProblems(page: Page): {
    nonTransportMessages: () => readonly string[];
    snapshot: () => RealtimeRuntimeProblemCounts;
    stop: () => void;
} {
    const problems: Array<{ readonly kind: "console" | "pageerror"; readonly message: string }> =
        [];
    const consoleListener = (message: import("@playwright/test").ConsoleMessage) => {
        if (message.type() === "error") problems.push({ kind: "console", message: message.text() });
    };
    const pageErrorListener = (error: Error) => {
        problems.push({ kind: "pageerror", message: error.message });
    };
    page.on("console", consoleListener);
    page.on("pageerror", pageErrorListener);

    return {
        nonTransportMessages: () =>
            problems.flatMap((problem) =>
                isTransportProblem(problem.message) ? [] : [problem.message]
            ),
        snapshot: () => {
            const transportProblems = problems.filter((problem) =>
                isTransportProblem(problem.message)
            ).length;
            return {
                consoleErrors: problems.filter((problem) => problem.kind === "console").length,
                nonTransportProblems: problems.length - transportProblems,
                pageErrors: problems.filter((problem) => problem.kind === "pageerror").length,
                transportProblems
            };
        },
        stop: () => {
            page.off("console", consoleListener);
            page.off("pageerror", pageErrorListener);
        }
    };
}

/**
 * Routes Realtime before navigation so selected live `vault_updates` pushes can be withheld on demand.
 * Frame bodies are never returned to callers; suppression tests must disable Playwright tracing so
 * the browser runner cannot retain them in retry artifacts.
 */
export async function suppressLiveVaultOpsPushes(page: Page): Promise<LivePushSuppression> {
    let suppressing = false;
    let suppressed = 0;

    await page.routeWebSocket(/\/realtime\/v1\/websocket/, (route) => {
        const server = route.connectToServer();
        route.onMessage((message) => server.send(message));
        server.onMessage((message) => {
            const text = typeof message === "string" ? message : message.toString("utf8");
            const isVaultOpsPush =
                text.includes('"postgres_changes"') && text.includes('"table":"vault_updates"');
            if (suppressing && isVaultOpsPush) {
                suppressed += 1;
                return;
            }
            route.send(message);
        });
    });

    return {
        start: () => {
            suppressing = true;
        },
        suppressedCount: () => suppressed
    };
}

function emptyGrantCounts(): RealtimeGrantCounts {
    return { total: 0, live: 0, revoked: 0, expiredUnrevoked: 0 };
}

function isUnknownRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function localEnvironment(): Readonly<Record<string, string>> {
    const entries = readFileSync(".env.local", "utf8")
        .split(/\r?\n/)
        .filter((line) => line.length > 0 && !line.startsWith("#"))
        .flatMap((line) => {
            const separator = line.indexOf("=");
            return separator > 0 ? [[line.slice(0, separator), line.slice(separator + 1)]] : [];
        });
    return Object.fromEntries(entries);
}

export function createAdminClient() {
    const fallback = localEnvironment();
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? fallback.NEXT_PUBLIC_SUPABASE_URL;
    const secretKey = process.env.SUPABASE_SECRET_KEY ?? fallback.SUPABASE_SECRET_KEY;
    if (!url || !secretKey) throw new Error("Supabase E2E fixture configuration is unavailable");
    return createClient(url, secretKey, {
        auth: { persistSession: false, autoRefreshToken: false }
    });
}

/** Service fixtures must use the same identity-scoped reads as the application. */
export async function readFixtureMembership(
    admin: ReturnType<typeof createAdminClient>,
    pubkeyHash: string,
    vaultId: string
) {
    const { data, error } = await admin
        .rpc("read_vault_memberships", {
            p_pubkey_hash: pubkeyHash,
            p_vault_id: vaultId
        })
        .single();
    if (
        error ||
        !isUnknownRecord(data) ||
        data.vault_id !== vaultId ||
        typeof data.encrypted_vault_key !== "string" ||
        typeof data.key_version !== "number"
    ) {
        throw new Error("Membership row is unavailable for the requested identity");
    }
    return {
        encryptedVaultKey: data.encrypted_vault_key,
        keyVersion: data.key_version,
        genesisOpId: typeof data.genesis_op_id === "string" ? data.genesis_op_id : null
    };
}

export async function readBrowserIdentity(page: Page): Promise<BrowserIdentitySession> {
    await initCrypto();
    const seed = await mnemonicToMasterSeed(fixturePhrase(page));
    try {
        const keys = deriveKeysFromSeed(seed);
        try {
            return {
                pubkeyHash: computePubkeyHash(keys.signing.publicKey),
                encPublicKey: publicKeyToBase64(keys.encryption.publicKey),
                encSecretKey: Buffer.from(keys.encryption.privateKey).toString("base64")
            };
        } finally {
            keys.signing.privateKey.fill(0);
            keys.encryption.privateKey.fill(0);
        }
    } finally {
        seed.fill(0);
    }
}

export async function readActiveVaultId(page: Page): Promise<string> {
    const stored = await page.evaluate(() => localStorage.getItem("moneyflow_active_vault"));
    const parsed: unknown = stored ? JSON.parse(stored) : null;
    if (!isUnknownRecord(parsed) || typeof parsed.id !== "string") {
        throw new Error("Active vault fixture is unavailable");
    }
    return parsed.id;
}

/**
 * Deterministic P05 transport fixture. P08 still owns the real invitation/key-wrap UI journey.
 * Secret material stays in test memory and is never returned to reports or console output.
 */
export async function shareActiveVaultWithMember(
    owner: Page,
    member: Page
): Promise<{
    vaultId: string;
    ownerHash: string;
    memberHash: string;
}> {
    const ownerIdentity = await readBrowserIdentity(owner);
    const memberIdentity = await readBrowserIdentity(member);
    const vaultId = await readActiveVaultId(owner);
    const admin = createAdminClient();

    const ownerMembership = await readFixtureMembership(admin, ownerIdentity.pubkeyHash, vaultId);
    const vaultKey = await unwrapKeyFromBase64(
        ownerMembership.encryptedVaultKey,
        ownerIdentity.encPublicKey,
        base64ToPrivateKey(ownerIdentity.encSecretKey)
    );
    const memberWrappedKey = await wrapKeyToBase64(
        vaultKey,
        memberIdentity.encPublicKey,
        base64ToPrivateKey(memberIdentity.encSecretKey)
    );
    // Transport fixtures use fresh, unrotated vaults. Exercise the scoped membership
    // RPCs with one-use synthetic identifiers without issuing a redeemable browser link.
    const invite = {
        p_vault_id: vaultId,
        p_role: "member",
        p_invite_pubkey: randomBytes(32).toString("base64"),
        p_redemption_pubkey: randomBytes(32).toString("base64"),
        p_encrypted_vault_key: memberWrappedKey
    };
    const { data: created, error: createError } = await admin
        .rpc("create_vault_invite", {
            ...invite,
            p_owner_pubkey_hash: ownerIdentity.pubkeyHash,
            p_expiry_hours: 1,
            p_confirm_owner: false,
            p_key_version: ownerMembership.keyVersion
        })
        .single();
    if (createError || !isUnknownRecord(created) || typeof created.id !== "string") {
        throw new Error("Member transport invitation could not be created");
    }
    const { error: acceptError } = await admin
        .rpc("accept_vault_invite", {
            ...invite,
            p_invite_id: created.id,
            p_pubkey_hash: memberIdentity.pubkeyHash,
            p_enc_public_key: memberIdentity.encPublicKey
        })
        .single();
    if (acceptError) throw new Error("Member transport fixture could not be created");

    await member.evaluate((selectedVaultId) => {
        localStorage.setItem(
            "moneyflow_active_vault",
            JSON.stringify({ id: selectedVaultId, name: "Shared Vault" })
        );
    }, vaultId);
    await reloadPage(member);
    if ((await readActiveVaultId(member)) !== vaultId)
        throw new Error("Shared vault was not selected");

    return {
        vaultId,
        ownerHash: ownerIdentity.pubkeyHash,
        memberHash: memberIdentity.pubkeyHash
    };
}

export async function countRealtimeGrants(pubkeyHash: string, vaultId: string): Promise<number> {
    return (await getRealtimeGrantAggregates(pubkeyHash, vaultId)).sync.total;
}

/** Returns sanitized lifecycle aggregates without grant, identity or vault identifiers. */
export async function getRealtimeGrantAggregates(
    pubkeyHash: string,
    vaultId: string
): Promise<RealtimeGrantAggregates> {
    const result: RealtimeGrantAggregates = {
        sync: emptyGrantCounts(),
        presence: emptyGrantCounts()
    };
    if (!/^[0-9a-f]{64}$/.test(pubkeyHash) || !/^[0-9a-f-]{36}$/.test(vaultId)) {
        throw new Error("Realtime grant lifecycle fixture scope is invalid");
    }

    const query = `COPY (
        SELECT purpose,
               count(*)::integer,
               count(*) FILTER (WHERE revoked_at IS NULL AND expires_at > clock_timestamp())::integer,
               count(*) FILTER (WHERE revoked_at IS NOT NULL)::integer,
               count(*) FILTER (WHERE revoked_at IS NULL AND expires_at <= clock_timestamp())::integer
        FROM public.realtime_grants
        WHERE pubkey_hash = '${pubkeyHash}' AND vault_id = '${vaultId}'::uuid
        GROUP BY purpose
        ORDER BY purpose
    ) TO STDOUT WITH (FORMAT csv);`;
    let output: string;
    try {
        output = execFileSync(
            "docker",
            [
                "exec",
                "-i",
                localDatabaseContainer,
                "psql",
                "-U",
                "postgres",
                "-d",
                "postgres",
                "-X",
                "-q"
            ],
            { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
        );
    } catch {
        throw new Error("Realtime grant lifecycle fixture query failed");
    }

    for (const line of output.trim().split("\n")) {
        if (!line) continue;
        const [purpose, total, live, revoked, expiredUnrevoked] = line.split(",");
        if (purpose !== "sync" && purpose !== "presence") continue;
        result[purpose] = {
            total: Number(total),
            live: Number(live),
            revoked: Number(revoked),
            expiredUnrevoked: Number(expiredUnrevoked)
        };
    }
    return result;
}

/** Returns sanitized permanent-op subscription counts without claims or identifiers. */
export function getRealtimeSubscriptionCounts(vaultId: string): RealtimeSubscriptionCounts {
    if (
        !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
            vaultId
        )
    ) {
        throw new Error("Realtime subscription fixture vault ID is invalid");
    }
    const query = `COPY (
        SELECT count(*)::integer,
               count(*) FILTER (WHERE subscription.claims ->> 'role' = 'authenticated')::integer,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1
                   FROM public.realtime_grants grant_row
                   JOIN public.vault_memberships membership
                     ON membership.vault_id = grant_row.vault_id
                    AND membership.pubkey_hash = grant_row.pubkey_hash
                    AND membership.role = grant_row.vault_role
                   JOIN public.vaults vault ON vault.id = grant_row.vault_id
                   WHERE grant_row.id::text = subscription.claims ->> 'jti'
                     AND grant_row.vault_id::text = subscription.claims ->> 'vault_id'
                     AND grant_row.vault_role = subscription.claims ->> 'vault_role'
                     AND grant_row.purpose = 'sync'
                     AND grant_row.revoked_at IS NULL
                     AND grant_row.expires_at > clock_timestamp()
                     AND vault.deleted_at IS NULL
                     AND subscription.claims ->> 'role' = 'authenticated'
                     AND subscription.claims ->> 'realtime_table' = 'vault_updates'
                     AND subscription.claims ->> 'realtime_purpose' = 'sync'
                     AND subscription.claims ->> 'realtime_topic' =
                         'vault:' || grant_row.vault_id::text || ':sync'
               ))::integer
        FROM realtime.subscription subscription
        WHERE subscription.entity = 'public.vault_updates'::regclass
          AND subscription.claims ->> 'vault_id' = '${vaultId}'
    ) TO STDOUT WITH (FORMAT csv);`;
    let output: string;
    try {
        output = execFileSync(
            "docker",
            [
                "exec",
                "-i",
                localDatabaseContainer,
                "psql",
                "-U",
                "postgres",
                "-d",
                "postgres",
                "-X",
                "-q"
            ],
            { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
        );
    } catch {
        throw new Error("Realtime subscription fixture query failed");
    }

    const [total, authenticated, liveExactGrant] = output.trim().split(",").map(Number);
    if (
        !Number.isInteger(total) ||
        !Number.isInteger(authenticated) ||
        !Number.isInteger(liveExactGrant)
    ) {
        throw new Error("Realtime subscription fixture result is invalid");
    }
    return { total, authenticated, liveExactGrant };
}

export async function removeFixtureMember(
    memberPubkeyHash: string,
    vaultId: string
): Promise<void> {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("leave_vault", {
        p_pubkey_hash: memberPubkeyHash,
        p_vault_id: vaultId
    });
    if (error || data !== true) throw new Error("Realtime member fixture removal failed");
}
