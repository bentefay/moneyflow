import { isLoopbackUrl } from "./enabled";

// The CLI sets this only for a loopback listener. Request headers alone cannot prove the peer.
export function isLocalDevelopment(): boolean {
    return (
        process.env.NODE_ENV === "development" &&
        process.env.MONEYTAG_DEV_LOOPBACK === "1" &&
        isLoopbackUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
    );
}
