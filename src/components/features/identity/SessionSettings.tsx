"use client";

import { type ReactNode, useState, useEffect } from "react";

import { Button } from "@/components/ui/button";
import { LOCK_EVENT } from "@/hooks/use-session-lock";
import { changeRememberDuration } from "@/lib/crypto/delegation";
import {
    getSession,
    idleKey,
    idleMinutes,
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
    const [idle, setIdle] = useState(() => idleMinutes(hash));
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
            <section className="max-w-md space-y-4" aria-labelledby="session-title">
                <h2 id="session-title" className="text-lg font-medium">
                    Security on this device
                </h2>
                <div className="space-y-2">
                    <label htmlFor="remember-duration" className="block text-sm font-medium">
                        Keep this vault unlocked on this device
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
                        Only use this on a trusted device. Anyone using this browser can open this
                        vault until the selected time runs out or you lock it. Restoring after a
                        refresh or browser restart requires an internet connection.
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
                        Could not save this preference. Check your connection and browser storage
                        settings.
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
