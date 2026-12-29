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
                standalone ? "min-w-0 rounded-xl border p-3 [&_input]:min-h-[44px]" : "space-y-2",
                className
            )}
        >
            <legend
                className={cn(
                    "text-xs font-medium uppercase",
                    standalone
                        ? "px-1 text-violet-700 dark:text-violet-300"
                        : "text-muted-foreground mb-1"
                )}
            >
                {legend}
            </legend>
            {standalone ? <div className="space-y-3">{children}</div> : children}
        </fieldset>
    );
}
