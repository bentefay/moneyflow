/**
 * Root tRPC Router
 *
 * Merges all sub-routers into a single app router.
 * This is the main entry point for tRPC.
 */

import { router } from "../trpc";
import { inviteRouter } from "./invite";
import { membershipRouter } from "./membership";
import { passkeyRouter } from "./passkey";
import { realtimeRouter } from "./realtime";
import { sessionRouter } from "./session";
import { syncRouter } from "./sync";
import { userRouter } from "./user";
import { vaultRouter } from "./vault";

/**
 * Root router that merges all sub-routers.
 */
export const appRouter = router({
    /** User identity and settings */
    user: userRouter,
    /** Vault CRUD and membership */
    vault: vaultRouter,
    /** Vault membership management */
    membership: membershipRouter,
    /** CRDT sync operations */
    sync: syncRouter,
    /** Short-lived vault-scoped Supabase Realtime authorization */
    realtime: realtimeRouter,
    session: sessionRouter,
    /** Vault invitations */
    invite: inviteRouter,
    /** WebAuthn PRF passkey registration and unlock */
    passkey: passkeyRouter
});

/**
 * Type definition for the app router.
 * Used for client-side type inference.
 */
export type AppRouter = typeof appRouter;
