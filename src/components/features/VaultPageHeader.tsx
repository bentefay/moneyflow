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
    readonly className?: string;
}

export function VaultPageHeader({
    title,
    description,
    action,
    children,
    className
}: VaultPageHeaderProps) {
    return (
        <div
            className={cn(
                "border-b bg-radial-[ellipse_at_top_left] from-violet-500/12 to-transparent to-70% px-3 py-4 md:px-6",
                className
            )}
        >
            <div className="max-w-3xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h1 className="text-2xl font-semibold">{title}</h1>
                    {action}
                </div>
                {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
                {children}
            </div>
        </div>
    );
}
