"use client";

import { usePathname } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";

import { UnlockAnimation, type UnlockStage } from "@/components/features/identity/UnlockAnimation";

type Phase = UnlockStage | "idle" | "vault-error" | "relocking";
const Transition = createContext<{ phase: Phase; setPhase: (phase: Phase) => void }>({
    phase: "idle",
    setPhase: () => {}
});
export const useUnlockTransition = () => useContext(Transition);

// The root layout survives both onboarding and app navigation. Keep the app at
// its final size behind the moving overlay, even while its route is loading.
export function UnlockTransitionProvider({ children }: { children: ReactNode }) {
    const [phase, setPhase] = useState<Phase>("idle");
    const path = usePathname();
    const finish = useCallback(
        () => setPhase((current) => (current === "relocking" ? "vault-error" : "idle")),
        []
    );
    const active = phase !== "idle" && phase !== "vault-error";
    useEffect(() => {
        if (!active) return;
        // A route error boundary or interrupted navigation can prevent the vault
        // provider from mounting. Allow the full 90s WebAuthn prompt plus navigation
        // before handing control back to the underlying page in that case.
        const timeout = setTimeout(
            finish,
            path === "/unlock" || path === "/transactions" ? 120_000 : 0
        );
        return () => clearTimeout(timeout);
    }, [active, path, finish]);
    return (
        <Transition.Provider value={{ phase, setPhase }}>
            <div className="contents" inert={active}>
                {children}
            </div>
            {active && (
                <UnlockAnimation
                    stage={phase === "relocking" ? "closing" : phase}
                    finish={finish}
                />
            )}
        </Transition.Provider>
    );
}
