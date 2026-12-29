"use client";

import {
    ChevronRight,
    Copy,
    Ellipsis,
    Loader2,
    Pencil,
    Plus,
    Search,
    Trash2,
    Upload
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger
} from "@/components/ui/dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { generateSeedPhrase, normalizeMnemonic, validateSeedPhrase } from "@/lib/crypto/seed";
import { scenarios } from "@/lib/development/catalog";
import {
    developmentIdentitiesEnabled,
    type IdentitySummary,
    identitySummarySchema
} from "@/lib/development/enabled";

import { SeedPhraseInput } from "./SeedPhraseInput";

const endpoint = "/api/dev-identities";
const headers = { "X-MoneyTag-Dev": "1", "Content-Type": "application/json" };

const groups = new Map<string, string>(scenarios.map(({ id, name }) => [id, name]));

type Panel =
    | { kind: "list" | "create" | "import" }
    | { kind: "rename" | "copy" | "forget"; identity: IdentitySummary };

const actions = {
    copy: "Copy phrase",
    forget: "Forget",
    rename: "Save changes",
    create: "Create and open",
    import: "Import and open"
};

const titles = {
    list: "Developer identities",
    create: "Create identity",
    import: "Import identity",
    rename: "Rename identity",
    forget: "Forget identity?",
    copy: "Copy recovery phrase?"
};

class LibraryError extends Error {}

async function request<T>(body: Record<string, string>, schema: z.ZodType<T>) {
    const response = await fetch(endpoint, {
        method: "POST",
        headers,
        cache: "no-store",
        redirect: "error",
        mode: "same-origin",
        credentials: "omit",
        referrerPolicy: "strict-origin",
        body: JSON.stringify(body)
    });
    const data: unknown = await response.json();
    if (!response.ok) {
        const error = z.object({ error: z.string() }).safeParse(data);
        if (error.success) throw new LibraryError(error.data.error);
        throw new LibraryError("Local developer identities are unavailable.");
    }
    const result = schema.safeParse(data);
    if (!result.success) throw new LibraryError("Invalid local identity data.");
    return result.data;
}

const readPhrase = async (id: string) =>
    (
        await request(
            { action: "read", id },
            z.object({ phrase: z.string().refine(validateSeedPhrase) })
        )
    ).phrase;

export interface DeveloperIdentitiesProps {
    /** Render the original lock unchanged when local debugging isn't enabled. */
    children: ReactNode;
    /** The production unlock flow, including identity registration and default vault creation. */
    onUnlock: (phrase: string) => Promise<void>;
}

export function DeveloperIdentities({ children, onUnlock }: DeveloperIdentitiesProps) {
    const [enabled, setEnabled] = useState(false);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (!developmentIdentitiesEnabled(window.location.origin)) return;
        const controller = new AbortController();
        void fetch(endpoint, {
            method: "HEAD",
            headers,
            cache: "no-store",
            redirect: "error",
            mode: "same-origin",
            credentials: "omit",
            referrerPolicy: "strict-origin",
            signal: controller.signal
        })
            .then((response) => setEnabled(response.status === 204))
            .catch(() => {
                /* A disabled or unavailable library leaves the normal unlock page intact. */
            });
        return () => controller.abort();
    }, []);
    if (!enabled) return children;

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <DialogTrigger
                        aria-label="Developer identities"
                        data-testid="developer-identities"
                        className="focus-visible:ring-ring cursor-pointer rounded-full transition-colors outline-none hover:bg-violet-500/15 focus-visible:ring-2"
                    >
                        {children}
                    </DialogTrigger>
                </TooltipTrigger>
                <TooltipContent sideOffset={6}>Developer identities</TooltipContent>
            </Tooltip>
            {open && (
                <IdentityLibrary
                    onUnlock={(phrase) => {
                        setOpen(false);
                        return onUnlock(phrase);
                    }}
                />
            )}
        </Dialog>
    );
}

function IdentityLibrary({ onUnlock }: Pick<DeveloperIdentitiesProps, "onUnlock">) {
    const [panel, setPanel] = useState<Panel>({ kind: "list" });
    const [items, setItems] = useState<IdentitySummary[]>([]);
    const [busy, setBusy] = useState(true);
    const [query, setQuery] = useState("");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const activePanel = useRef<HTMLDivElement>(null);
    useEffect(() => {
        activePanel.current?.querySelector<HTMLElement>("input,button")?.focus();
    }, [panel]);

    function change(next: Panel) {
        setPanel(next);
        setError("");
        setNotice("");
    }

    async function perform(task: () => Promise<void>) {
        setBusy(true);
        setError("");
        setNotice("");
        try {
            await task();
        } catch (cause) {
            setError(
                cause instanceof LibraryError
                    ? cause.message
                    : "Couldn’t complete this action. Check your local developer setup and try again."
            );
        } finally {
            setBusy(false);
        }
    }

    useEffect(() => {
        void request({ action: "list" }, z.object({ identities: z.array(identitySummarySchema) }))
            .then(({ identities }) => setItems(identities))
            .catch(() => setError("Couldn’t load identities. Reopen this dialog to try again."))
            .finally(() => setBusy(false));
    }, []);

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(event.currentTarget);
        void perform(async () => {
            const success = z.object({ ok: z.literal(true) });
            if (panel.kind === "copy") {
                const phrase = await readPhrase(panel.identity.id);
                if (!activePanel.current) return;
                await navigator.clipboard.writeText(phrase);
                change({ kind: "list" });
                setNotice("Recovery phrase copied.");
                return;
            }
            if (panel.kind === "forget") {
                await request({ action: "forget", id: panel.identity.id }, success);
                setItems(items.filter((item) => item.id !== panel.identity.id));
                change({ kind: "list" });
                return;
            }
            const name = String(data.get("name")).trim();
            const description = String(data.get("description")).trim();
            if (!name) throw new LibraryError("Enter a name.");
            if (panel.kind === "rename") {
                await request(
                    { action: "rename", id: panel.identity.id, name, description },
                    success
                );
                setItems(
                    items.map((item) =>
                        item.id === panel.identity.id ? { ...item, name, description } : item
                    )
                );
                setQuery("");
                change({ kind: "list" });
                return;
            }
            const phrase =
                panel.kind === "create"
                    ? generateSeedPhrase()
                    : normalizeMnemonic(String(data.get("phrase") ?? ""));
            if (!validateSeedPhrase(phrase))
                throw new LibraryError("Enter a valid 12-word test recovery phrase.");
            await request(
                { action: "save", name, description, phrase },
                z.object({ id: z.string() })
            );
            if (activePanel.current) await onUnlock(phrase);
        });
    }

    const current = "identity" in panel ? panel.identity : undefined;
    const grouped = new Map<string, IdentitySummary[]>();
    for (const item of items) {
        const label = item.scenario
            ? (groups.get(item.scenario) ?? item.scenario)
            : "My identities";
        if (
            ![label, item.id, item.name, item.description]
                .join(" ")
                .toLowerCase()
                .includes(query.trim().toLowerCase())
        )
            continue;
        const list = grouped.get(label) ?? [];
        list.push(item);
        grouped.set(label, list);
    }

    return (
        <DialogContent
            className="flex max-h-[90dvh] flex-col gap-5 overflow-y-auto rounded-2xl p-4 sm:p-6"
            aria-busy={busy}
            ref={activePanel}
        >
            <DialogHeader className="pr-6 text-left">
                <DialogTitle>{titles[panel.kind]}</DialogTitle>
                <DialogDescription className="wrap-anywhere">
                    {panel.kind === "forget"
                        ? `Remove ${panel.identity.name} from this computer? The vault stays intact. Keep a copy of the phrase if you need access again.`
                        : panel.kind === "copy"
                          ? `Anyone with this phrase can open ${panel.identity.name}’s vaults. This puts it on the system clipboard.`
                          : "Test data only. Recovery phrases are saved in plain text on this computer."}
                </DialogDescription>
            </DialogHeader>

            {panel.kind === "list" ? (
                <>
                    <div className="relative shrink-0">
                        <Search
                            aria-hidden
                            className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4"
                        />
                        <Input
                            aria-label="Search identities"
                            placeholder="Search identities"
                            className="h-10 pl-9"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                        />
                    </div>
                    {grouped.size === 0 && !busy && !error && (
                        <p className="text-muted-foreground py-4 text-center text-sm">
                            {items.length === 0
                                ? "No saved identities yet. Create a test identity or use “run dev seed all”."
                                : "No identities match your search."}
                        </p>
                    )}
                    {grouped.size > 0 && (
                        <div className="min-h-24 space-y-5 overflow-y-auto overscroll-contain">
                            {[...grouped].map(([label, entries]) => (
                                <section key={label} className="min-w-0">
                                    <h3 className="text-muted-foreground mb-2 text-xs font-medium">
                                        {label}
                                    </h3>
                                    <ul className="bg-muted/25 divide-y overflow-hidden rounded-xl border">
                                        {entries.map((item) => (
                                            <IdentityRow
                                                key={item.id}
                                                item={item}
                                                busy={busy}
                                                change={change}
                                                open={() =>
                                                    void perform(async () => {
                                                        const phrase = await readPhrase(item.id);
                                                        if (activePanel.current)
                                                            await onUnlock(phrase);
                                                    })
                                                }
                                            />
                                        ))}
                                    </ul>
                                </section>
                            ))}
                        </div>
                    )}
                    <div className="flex shrink-0 flex-wrap gap-2">
                        <Button
                            className="flex-1"
                            variant="brand"
                            disabled={busy}
                            onClick={() => change({ kind: "create" })}
                        >
                            <Plus /> Create identity
                        </Button>
                        <Button
                            className="h-11 flex-1 rounded-xl"
                            variant="outline"
                            disabled={busy}
                            onClick={() => change({ kind: "import" })}
                        >
                            <Upload /> Import identity
                        </Button>
                    </div>
                </>
            ) : (
                <form method="dialog" autoComplete="off" className="space-y-4" onSubmit={submit}>
                    {panel.kind !== "forget" && panel.kind !== "copy" && (
                        <>
                            <Label className="grid gap-2">
                                Name
                                <Input
                                    name="name"
                                    required
                                    maxLength={80}
                                    defaultValue={current?.name}
                                />
                            </Label>
                            <Label className="grid gap-2">
                                Description (optional)
                                <Input
                                    name="description"
                                    maxLength={240}
                                    defaultValue={current?.description}
                                />
                            </Label>
                            {panel.kind === "import" && (
                                <SeedPhraseInput
                                    allowAutofill={false}
                                    autoFocus={false}
                                    disabled={busy}
                                />
                            )}
                        </>
                    )}
                    <div className="flex flex-wrap justify-end gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => change({ kind: "list" })}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            disabled={busy}
                            variant={panel.kind === "forget" ? "destructive" : "default"}
                        >
                            {actions[panel.kind]}
                        </Button>
                    </div>
                </form>
            )}
            {busy && (
                <span
                    role="status"
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                >
                    <Loader2 className="size-4 animate-spin" />
                    Working…
                </span>
            )}
            {error && (
                <p role="alert" className="text-destructive text-sm">
                    {error}
                </p>
            )}
            {notice && (
                <p role="status" className="text-muted-foreground text-sm">
                    {notice}
                </p>
            )}
        </DialogContent>
    );
}

function IdentityRow({
    item,
    busy,
    change,
    open
}: {
    item: IdentitySummary;
    busy: boolean;
    change: (next: Panel) => void;
    open: () => void;
}) {
    return (
        <li className="hover:bg-accent/70 flex items-center pr-1">
            <button
                type="button"
                disabled={busy}
                aria-label={`Open ${item.name}`}
                data-dev-identity={item.id}
                className="focus-visible:ring-ring flex min-w-0 flex-1 cursor-pointer items-center gap-3 p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset"
                onClick={open}
            >
                <span
                    aria-hidden
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-sm font-semibold text-violet-800 dark:text-violet-300"
                >
                    {item.name.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">
                    {item.name}
                    {item.description && (
                        <span className="text-muted-foreground block text-xs font-normal">
                            {item.description}
                        </span>
                    )}
                </span>
                <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
            </button>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        aria-label={`Options for ${item.name}`}
                        disabled={busy}
                        variant="ghost"
                        size="icon-lg"
                    >
                        <Ellipsis />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => change({ kind: "rename", identity: item })}>
                        <Pencil /> Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => change({ kind: "copy", identity: item })}>
                        <Copy /> Copy recovery phrase
                    </DropdownMenuItem>
                    {!item.scenario && (
                        <DropdownMenuItem
                            variant="destructive"
                            onSelect={() =>
                                change({
                                    kind: "forget",
                                    identity: item
                                })
                            }
                        >
                            <Trash2 /> Forget
                        </DropdownMenuItem>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
        </li>
    );
}
