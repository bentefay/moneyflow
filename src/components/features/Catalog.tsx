import { ArrowRight, Plus } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface CatalogProps {
    /** Page heading and supporting guidance. */
    readonly title: string;
    readonly description: string;
    /** Primary create action, hidden while its inline form is open. */
    readonly action: string;
    readonly onCreate?: () => void;
    readonly actionTestId?: string;
    /** List and inline editor. */
    readonly children: ReactNode;
    readonly className?: string;
}

export function Catalog({
    title,
    description,
    action,
    onCreate,
    actionTestId,
    children,
    className
}: CatalogProps) {
    return (
        <div className="h-full overflow-auto">
            <div className="border-b bg-radial-[ellipse_at_top_left] from-violet-500/12 to-transparent to-70% px-3 py-6 md:px-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h1 className="text-2xl font-semibold">{title}</h1>
                    {onCreate && (
                        <Button
                            type="button"
                            className="min-h-[44px] rounded-xl bg-violet-700 text-white shadow-sm hover:bg-violet-800 dark:bg-violet-600 dark:hover:bg-violet-700"
                            onClick={onCreate}
                            data-testid={actionTestId}
                        >
                            <Plus aria-hidden="true" />
                            {action}
                        </Button>
                    )}
                </div>
                <p className="text-muted-foreground mt-2 max-w-[60ch] text-sm">{description}</p>
            </div>
            <div className="px-3 py-6 md:px-6">
                <div className={cn("max-w-[52rem] space-y-5", className)}>{children}</div>
            </div>
        </div>
    );
}

export interface CatalogExampleProps {
    /** The example reflects one of the three catalog workflows. */
    readonly kind: "tags" | "aliases" | "rules";
    readonly className?: string;
}

const examples = {
    tags: {
        title: "Start with a tag",
        detail: "Group related costs with nested tags. Here’s one way to organise food spending."
    },
    aliases: {
        title: "Give a payment a clearer name",
        detail: "Edit a description in Transactions to save an alias for the original bank description."
    },
    rules: {
        title: "No automation rules yet",
        detail: "Match a bank description to tag the same shop automatically on future imports."
    }
};

export function CatalogExample({ kind, className }: CatalogExampleProps) {
    const { title, detail } = examples[kind];
    const source =
        "rounded-lg border border-violet-300 bg-violet-100 px-3 py-2 text-violet-800 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-200";
    const output =
        "rounded-lg border border-teal-300 bg-teal-100 px-3 py-2 text-teal-800 dark:border-teal-700 dark:bg-teal-950 dark:text-teal-200";
    return (
        <div
            data-testid="catalog-example"
            className={cn(
                "rounded-2xl border border-violet-400/25 bg-radial-[ellipse_at_top] from-violet-500/10 to-teal-500/5 px-3 py-12 text-center",
                className
            )}
        >
            {kind === "tags" ? (
                <div className="mx-auto grid max-w-60 grid-cols-2 gap-x-2 text-sm font-semibold">
                    <span className={cn(source, "col-span-2 justify-self-center px-5")}>Food</span>
                    <div aria-hidden="true" className="col-span-2 mx-auto h-3 w-px bg-violet-400" />
                    <div
                        aria-hidden="true"
                        className="col-span-2 mx-auto h-3 w-1/2 rounded-t-lg border-x border-t border-violet-400"
                    />
                    <span className={output}>Groceries</span>
                    <span className={output}>Dining out</span>
                </div>
            ) : (
                <div className="flex flex-wrap items-center justify-center gap-2 text-sm font-semibold">
                    <span className={source}>MARKET 014</span>
                    <ArrowRight className="text-muted-foreground size-4" aria-hidden="true" />
                    <span className={output}>{kind === "rules" ? "Groceries" : "Market"}</span>
                </div>
            )}
            <h2 className="mt-7 text-xl font-semibold">{title}</h2>
            <p className="text-muted-foreground mx-auto mt-2 max-w-[36ch]">{detail}</p>
        </div>
    );
}
