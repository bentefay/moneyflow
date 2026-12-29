"use client";

import { useId, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { Input } from "./input";

interface InlineTextFieldProps {
    label: string;
    value: string;
    display: string;
    /** Return an error message when the mutation is rejected. */
    onSave: (value: string) => string | void;
    className?: string;
    inputClassName?: string;
    inputTestId?: string;
}

export function InlineTextField({
    label,
    value,
    display,
    onSave,
    className,
    inputClassName,
    inputTestId
}: InlineTextFieldProps) {
    const [original, setOriginal] = useState<string | null>(null);
    const [error, setError] = useState<string>();
    const errorId = useId();
    const trigger = useRef<HTMLButtonElement>(null);

    if (original == null) {
        return (
            <button
                ref={trigger}
                type="button"
                title={label}
                onClick={() => setOriginal(value)}
                className={cn(
                    "hover:bg-accent focus-visible:ring-ring block w-full min-w-0 cursor-text truncate rounded px-1 text-left focus-visible:ring-2",
                    className
                )}
            >
                {display}
            </button>
        );
    }

    function finish(restoreFocus: boolean) {
        setOriginal(null);
        setError(undefined);
        if (restoreFocus) requestAnimationFrame(() => trigger.current?.focus());
    }

    function save(text: string, restoreFocus: boolean) {
        const next = text.trim();
        if (next !== original && next !== value) {
            const message = onSave(next);
            if (message) {
                setError(message);
                return;
            }
        }
        finish(restoreFocus);
    }

    return (
        <div className="min-w-0 flex-1">
            <Input
                autoFocus
                defaultValue={original}
                aria-label={label}
                placeholder={label}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? errorId : undefined}
                data-testid={inputTestId}
                className={cn("h-8", inputClassName)}
                onFocus={(event) => event.currentTarget.select()}
                onChange={() => setError(undefined)}
                onBlur={(event) => save(event.currentTarget.value, false)}
                onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter") {
                        event.preventDefault();
                        save(event.currentTarget.value, true);
                    }
                    if (event.key === "Escape") {
                        event.preventDefault();
                        finish(true);
                    }
                }}
            />
            {error && (
                <p id={errorId} role="alert" className="text-destructive mt-1 text-sm">
                    {error}
                </p>
            )}
        </div>
    );
}
