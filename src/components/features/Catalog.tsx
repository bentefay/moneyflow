import { ArrowRight, Plus } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { VaultPageHeader, vaultPageWidths } from "./VaultPageHeader";

export interface CatalogProps {
    /** Page heading and supporting guidance. */
    readonly title: string;
    readonly description: string;
    /** Primary create action, hidden while its inline form is open. */
    readonly action: string;
    readonly onCreate?: () => void;
    readonly actionTestId?: string;
    readonly wide?: boolean;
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
    wide = false,
    children,
    className
}: CatalogProps) {
    return (
        <div className="h-full overflow-auto">
            <VaultPageHeader
                width={wide ? "workspace" : "standard"}
                title={title}
                description={description}
                action={
                    <Button
                        type="button"
                        variant="brand"
                        className={onCreate ? undefined : "invisible transition-none"}
                        aria-hidden={!onCreate}
                        disabled={!onCreate}
                        onClick={onCreate}
                        data-testid={onCreate ? actionTestId : undefined}
                    >
                        <Plus aria-hidden="true" />
                        {action}
                    </Button>
                }
            />
            <div className="px-3 py-6 md:px-6">
                <div
                    className={cn(
                        "space-y-5",
                        wide ? vaultPageWidths.workspace : vaultPageWidths.standard,
                        className
                    )}
                >
                    {children}
                </div>
            </div>
        </div>
    );
}

export interface CatalogExampleProps {
    /** The example reflects one of the three catalog workflows. */
    readonly kind: "tags" | "aliases" | "rules";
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

export function CatalogExample({ kind }: CatalogExampleProps) {
    const { title, detail } = examples[kind];
    const source =
        "rounded-lg border border-violet-300 bg-violet-100 px-3 py-2 text-violet-800 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-200";
    const output =
        "rounded-lg border border-teal-300 bg-teal-100 px-3 py-2 text-teal-800 dark:border-teal-700 dark:bg-teal-950 dark:text-teal-200";
    return (
        <div
            data-testid="catalog-example"
            className="rounded-2xl border border-violet-400/25 bg-radial-[ellipse_at_top] from-violet-500/10 to-teal-500/5 px-3 py-12 text-center"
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
