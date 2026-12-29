"use client";

import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { LOCK_EVENT } from "@/hooks/use-session-lock";
import { getSession, idleKey, idleMinutes, remembers, setRemember } from "@/lib/crypto/session";

export function SessionSettings({ children }: { children: ReactNode }) {
    const session = getSession();
    const hash = session?.pubkeyHash ?? "";
    const [enabled, setEnabled] = useState(() => remembers(hash));
    const [idle, setIdle] = useState(() => idleMinutes(hash));
    const [failed, setFailed] = useState(false);
    const restored = Boolean(session?.delegationId);
    return (
        <>
            <section className="max-w-md space-y-4" aria-labelledby="session-title">
                <h2 id="session-title" className="text-lg font-medium">
                    Security on this device
                </h2>
                <label className="flex items-center gap-2 text-sm font-medium">
                    <Checkbox
                        checked={enabled}
                        disabled={restored && !enabled}
                        onCheckedChange={(value) => {
                            try {
                                setRemember(value === true);
                                setEnabled(value === true);
                                setFailed(false);
                            } catch {
                                setFailed(true);
                            }
                        }}
                    />
                    Keep me unlocked when I refresh
                </label>
                <p className="text-muted-foreground text-sm">
                    Remember one vault in this tab for up to 12 hours. Refreshing requires an
                    internet connection. Use only on a trusted device.
                </p>
                <label className="flex items-center justify-between gap-2 text-sm">
                    Lock after inactivity
                    <select
                        className="bg-background rounded-md border px-3 py-2"
                        disabled={restored}
                        value={idle}
                        onChange={(event) => {
                            try {
                                localStorage.setItem(idleKey(hash), event.target.value);
                                setIdle(Number(event.target.value));
                                setFailed(false);
                            } catch {
                                setFailed(true);
                            }
                        }}
                    >
                        <option value={0}>Off</option>
                        {[5, 15, 60].map((minutes) => (
                            <option key={minutes} value={minutes}>
                                {minutes} minutes
                            </option>
                        ))}
                    </select>
                </label>
                {failed && (
                    <p role="alert" className="text-destructive text-sm">
                        Could not save this preference. Check your browser’s storage settings.
                    </p>
                )}
                {restored && (
                    <>
                        <p className="text-muted-foreground text-sm">
                            Unlock again to switch vaults or manage members, passkeys and security
                            settings.
                        </p>
                        <Button
                            variant="outline"
                            onClick={() => window.dispatchEvent(new Event(LOCK_EVENT))}
                        >
                            Unlock again
                        </Button>
                    </>
                )}
            </section>
            {!restored && children}
        </>
    );
}
