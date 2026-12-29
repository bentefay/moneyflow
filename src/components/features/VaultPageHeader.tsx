import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface VaultPageHeaderProps {
    /** The page heading and optional guidance shown beneath it. */
    readonly title: string;
    readonly description?: string;
    /** The primary action aligned with the right edge of the content. */
    readonly action?: ReactNode;
    /** Secondary navigation below the title. */
    readonly children?: ReactNode;
    /** Allow extra width for pages with a multi-column table. */
    readonly wide?: boolean;
    readonly className?: string;
}

export function VaultPageHeader({
    title,
    description,
    action,
    children,
    wide = false,
    className
}: VaultPageHeaderProps) {
    return (
        <div
            className={cn(
                "border-b bg-radial-[ellipse_at_top_left] from-violet-500/12 to-transparent to-70% p-3 md:p-6",
                className
            )}
        >
            <div className={wide ? "max-w-5xl" : "max-w-3xl"}>
                <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-[1_1_9rem]">
                        <h1 className="text-2xl font-semibold">{title}</h1>
                        {description && (
                            <p className="text-muted-foreground mt-1 text-sm">{description}</p>
                        )}
                    </div>
                    {action}
                </div>
                {children}
            </div>
        </div>
    );
}
