"use client";
import { type ReactNode, useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { RuleReachKind } from "@/lib/domain/automation/rules";

import { RuleFieldset } from "./RuleFieldset";

export interface RuleReachControlProps {
    /** The reach to apply when the user confirms. */
    readonly value: RuleReachKind;
    readonly onChange: (kind: RuleReachKind) => void;
    /** Fixed to the transaction date for pending edits. */
    readonly date: string;
    readonly onDateChange?: (date: string) => void;
    readonly specificLabel?: string;
    readonly fromHint?: string;
    readonly allHint?: string;
    readonly error?: string;
    /** Additional controls and population feedback for the same reach choice. */
    readonly children?: ReactNode;
    readonly standalone?: boolean;
    readonly className?: string;
}
export function RuleReachControl({
    value,
    onChange,
    date,
    onDateChange,
    specificLabel,
    fromHint,
    allHint,
    error,
    children,
    standalone,
    className
}: RuleReachControlProps) {
    const id = useId();
    const choice = (kind: RuleReachKind, label: string, hint?: string) => (
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1">
            <RadioGroupItem
                id={id + kind}
                data-testid={"rule-reach-" + kind}
                value={kind}
                aria-describedby={hint ? id + kind + "-hint" : undefined}
            />
            <Label className="cursor-pointer leading-5 font-normal" htmlFor={id + kind}>
                {label}
            </Label>
            {hint ? (
                <p id={id + kind + "-hint"} className="text-muted-foreground col-start-2 text-xs">
                    {hint}
                </p>
            ) : null}
        </div>
    );
    return (
        <RuleFieldset legend="Reach" standalone={standalone} className={className}>
            <RadioGroup
                aria-label="Rule reach"
                value={value}
                onValueChange={(next) => {
                    if (next === "all" || next === "from" || next === "transactions")
                        onChange(next);
                }}
            >
                {specificLabel == null ? null : choice("transactions", specificLabel)}
                {choice("from", "From this date", fromHint)}
                {onDateChange && value === "from" ? (
                    <Input
                        aria-label="Reach start date"
                        type="date"
                        value={date}
                        aria-invalid={error != null}
                        onChange={(event) => onDateChange(event.target.value)}
                    />
                ) : null}
                {choice("all", "All matching", allHint)}
            </RadioGroup>
            {error ? (
                <p role="alert" className="text-destructive text-xs">
                    {error}
                </p>
            ) : null}
            {children}
        </RuleFieldset>
    );
}
