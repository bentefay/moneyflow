import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface RuleFieldsetProps {
    /** The section name announced to assistive technology. */
    readonly legend: string;
    /** Only the standalone editor surrounds each section with a border. */
    readonly standalone?: boolean;
    readonly children: ReactNode;
    readonly className?: string;
}

export function RuleFieldset({ legend, standalone, children, className }: RuleFieldsetProps) {
    return (
        <fieldset
            className={cn(
                "min-w-0",
                standalone && "rounded-xl border p-3 [&_input]:min-h-[44px]",
                className
            )}
        >
            <legend
                className={cn(
                    "text-xs font-semibold tracking-wide text-violet-700 uppercase dark:text-violet-300",
                    standalone ? "px-1" : "mb-2"
                )}
            >
                {legend}
            </legend>
            <div className="space-y-3">{children}</div>
        </fieldset>
    );
}
