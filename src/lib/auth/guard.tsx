/**
 * Auth Guard
 *
 * Client-side authentication guard that redirects unauthenticated
 * users to the unlock page.
 *
 * Features:
 * - HOC pattern for wrapping protected pages/layouts
 * - Hook for conditional rendering
 * - Loading state while checking authentication
 * - Automatic redirect to /unlock
 */

"use client";

import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";

import { getSession, hasSession, restoreSession } from "@/lib/crypto/session";

// ============================================================================
// Constants
// ============================================================================

/** Routes that don't require authentication */
export const PUBLIC_ROUTES = ["/", "/unlock", "/new-user", "/invite"] as const;

/** Route to redirect unauthenticated users to */
export const UNLOCK_ROUTE = "/unlock";

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Check if a path is public (doesn't require auth).
 */
export function isPublicRoute(path: string): boolean {
    return PUBLIC_ROUTES.some((route) => {
        if (route === path) return true;
        // Handle dynamic routes like /invite/[token]
        if (route === "/invite" && path.startsWith("/invite/")) return true;
        return false;
    });
}

/**
 * Synchronously check if user is authenticated.
 * Uses browser session state, so only works client-side.
 */
export function isAuthenticated(): boolean {
    if (typeof window === "undefined") return false;
    return hasSession();
}

/**
 * Get the current user's pubkey hash.
 * Returns null if not authenticated.
 */
export function getCurrentPubkeyHash(): string | null {
    const session = getSession();
    return session?.pubkeyHash ?? null;
}

// ============================================================================
// useAuthGuard Hook
// ============================================================================

export interface UseAuthGuardOptions {
    /** Whether to redirect if not authenticated */
    redirect?: boolean;
    /** Custom redirect path */
    redirectTo?: string;
}

export interface UseAuthGuardReturn {
    /** Whether the user is authenticated */
    isAuthenticated: boolean;
    /** Whether we're still checking auth status */
    isLoading: boolean;
    /** The current user's pubkey hash (null if not authenticated) */
    pubkeyHash: string | null;
}

/**
 * Hook to check authentication status and optionally redirect.
 */
export function useAuthGuard(options: UseAuthGuardOptions = {}): UseAuthGuardReturn {
    const { redirect = true, redirectTo = UNLOCK_ROUTE } = options;
    const router = useRouter();
    const pathname = usePathname();

    // Hold the mounted identity through lock retries. SessionBoundary hides the app
    // and reloads after durability succeeds. Each request independently checks authority.
    const [identityHash, setIdentityHash] = useState<string | null>();
    useEffect(() => {
        let cancelled = false;
        void restoreSession().then((session) => {
            if (!cancelled) setIdentityHash(session?.pubkeyHash ?? null);
        });
        return () => {
            cancelled = true;
        };
    }, []);
    const hydrated = identityHash !== undefined;
    const pubkeyHash = identityHash ?? null;
    const authenticated = pubkeyHash !== null;

    // Handle redirect
    useEffect(() => {
        if (!redirect || !hydrated) return;

        // Don't redirect on public routes
        if (isPublicRoute(pathname)) return;

        // Redirect if not authenticated
        if (!authenticated) {
            const destination = pathname + window.location.search;
            router.replace(
                redirectTo === UNLOCK_ROUTE
                    ? UNLOCK_ROUTE + "?returnTo=" + encodeURIComponent(destination)
                    : redirectTo
            );
        }
    }, [authenticated, hydrated, redirect, redirectTo, pathname, router]);

    return {
        isAuthenticated: authenticated,
        isLoading: !hydrated,
        pubkeyHash
    };
}

// ============================================================================
// AuthGuard Component
// ============================================================================

export interface AuthGuardProps {
    /** Children to render when authenticated */
    children: ReactNode;
    /** Loading component/element while checking auth */
    fallback?: ReactNode;
    /** Where to redirect unauthenticated users */
    redirectTo?: string;
}

/**
 * Component that protects its children with authentication.
 * Use this in layouts or wrap around protected content.
 */
export function AuthGuard({
    children,
    fallback,
    redirectTo = UNLOCK_ROUTE
}: AuthGuardProps): ReactNode {
    const { isAuthenticated, isLoading } = useAuthGuard({
        redirect: true,
        redirectTo
    });

    if (isLoading) {
        return fallback ?? <DefaultLoadingComponent />;
    }

    if (!isAuthenticated) {
        // Return fallback while redirect happens
        return fallback ?? <DefaultLoadingComponent />;
    }

    return children;
}

// ============================================================================
// Default Loading Component
// ============================================================================

function DefaultLoadingComponent() {
    return (
        <div className="flex min-h-screen items-center justify-center">
            <div className="flex flex-col items-center gap-4">
                <div className="border-primary h-8 w-8 animate-spin rounded-full border-4 border-t-transparent" />
                <p className="text-muted-foreground text-sm">Loading...</p>
            </div>
        </div>
    );
}
