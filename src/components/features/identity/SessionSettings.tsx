"use client";

import { type ReactNode, useState, useEffect } from "react";

import { Button } from "@/components/ui/button";
import { LOCK_EVENT } from "@/hooks/use-session-lock";
import { changeRememberDuration } from "@/lib/crypto/delegation";
import {
    getSession,
    idleKey,
    idleMinutes,
    inactivityOptions,
    preferenceKey,
    rememberDuration,
    type RememberDuration
} from "@/lib/crypto/session";

const durations: ReadonlyArray<{ value: RememberDuration; label: string }> = [
    { value: "off", label: "Off" },
    { value: 12, label: "12 hours" },
    { value: 24, label: "24 hours" },
    { value: 168, label: "7 days" },
    { value: 720, label: "30 days" },
    { value: 0, label: "Until I lock it" }
];

export function SessionSettings({ children }: { children: ReactNode }) {
    const session = getSession();
    const hash = session?.pubkeyHash ?? "";
    const [duration, setDuration] = useState(() => rememberDuration(hash));
    const [saving, setSaving] = useState(false);
    const [idle, setIdle] = useState<number>(() => idleMinutes(hash));
    const [failed, setFailed] = useState(false);
    const restored = Boolean(session?.delegationId);

    useEffect(() => {
        const syncPreferences = (event: StorageEvent) => {
            if (event.key === preferenceKey(hash)) setDuration(rememberDuration(hash));
            if (event.key === idleKey(hash)) setIdle(idleMinutes(hash));
        };
        window.addEventListener("storage", syncPreferences);
        return () => window.removeEventListener("storage", syncPreferences);
    }, [hash]);

    async function changeDuration(value: string) {
        const option = durations.find((item) => String(item.value) === value);
        if (!option || saving || (restored && option.value !== "off")) return;
        setSaving(true);
        setFailed(false);
        try {
            await changeRememberDuration(option.value);
            setDuration(option.value);
            if (restored) window.dispatchEvent(new Event(LOCK_EVENT));
        } catch {
            setDuration(rememberDuration(hash));
            setFailed(true);
        } finally {
            setSaving(false);
        }
    }

    return (
        <>
            <section className="max-w-md space-y-4 py-6" aria-labelledby="session-title">
                <h2 id="session-title" className="text-lg font-medium">
                    Security on this device
                </h2>
                <div className="space-y-2">
                    <label htmlFor="remember-duration" className="block text-sm font-medium">
                        Require full unlock after
                    </label>
                    <select
                        id="remember-duration"
                        className="bg-background w-full rounded-md border px-3 py-2 text-sm"
                        value={duration}
                        disabled={saving || (restored && duration === "off")}
                        aria-describedby="remember-help"
                        onChange={(event) => void changeDuration(event.target.value)}
                    >
                        {durations.map(({ value, label }) => (
                            <option
                                key={value}
                                value={value}
                                disabled={restored && value !== "off" && value !== duration}
                            >
                                {label}
                            </option>
                        ))}
                    </select>
                    <p id="remember-help" className="text-muted-foreground text-sm">
                        {duration === "off"
                            ? "Off means you must unlock after every refresh or browser restart."
                            : "Only use this on a trusted device. Anyone using this browser can reopen this vault while it’s remembered. Reopening requires an internet connection."}
                        {duration !== "off" &&
                            duration !== 0 &&
                            " Time starts at your last full unlock. When it runs out, even an active tab locks."}
                        {duration === 0 &&
                            " This option has no automatic expiry. Lock while online to revoke access on the server."}
                        {restored && " Choosing Off locks restored tabs now."}
                    </p>
                    {saving && (
                        <p role="status" className="text-muted-foreground text-sm">
                            Saving your preference…
                        </p>
                    )}
                </div>
                <label className="flex items-center justify-between gap-2 text-sm">
                    Lock after inactivity
                    <select
                        className="bg-background rounded-md border px-3 py-2"
                        disabled={restored}
                        aria-describedby="idle-help"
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
                        {inactivityOptions.map(({ minutes, label }) => (
                            <option key={minutes} value={minutes}>
                                {label}
                            </option>
                        ))}
                    </select>
                </label>
                <p id="idle-help" className="text-muted-foreground text-sm">
                    Activity restarts this timer. Time with the browser closed counts as inactivity.
                    Whichever limit comes first locks the vault and clears remembered access.
                </p>
                {failed && (
                    <p role="alert" className="text-destructive text-sm">
                        Could not save this preference. Check your connection and browser storage
                        settings.
                    </p>
                )}
                {restored && (
                    <>
                        <p id="access" className="text-muted-foreground text-sm">
                            Unlock again to switch vaults or manage members, passkeys and security
                            settings.
                        </p>
                        <Button
                            id="recovery"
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
