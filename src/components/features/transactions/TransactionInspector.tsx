"use client";

import { ChevronUp, X } from "lucide-react";
import { Tabs } from "radix-ui";
import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useTypingSync } from "@/hooks/use-sync-status";
import { cn } from "@/lib/utils";

import type { TransactionGridWorkspaceController } from "./hooks/useTransactionGridController";
import {
    asTransactionId,
    type TransactionId,
    type TransactionInspectorBindingRegistration
} from "./table-model";
import {
    TransactionInspectorAutomation,
    type TransactionInspectorAutomationContext
} from "./TransactionInspectorAutomation";

const sections = ["Notes", "Automation"] as const;
type InspectorSection = (typeof sections)[number];

// Keep both sections mounted so switching tabs preserves the controller's editor registrations.
function InspectorPanel({
    name,
    mobile,
    children
}: {
    name: InspectorSection;
    mobile: boolean;
    children: ReactElement;
}) {
    // The desktop inspector is a continuous document. Preserve its DOM across breakpoint changes.
    const panelProps = mobile
        ? { className: "data-[state=inactive]:hidden" }
        : { role: undefined, "aria-labelledby": undefined, tabIndex: undefined };
    return (
        <Tabs.Content forceMount value={name} {...panelProps}>
            {children}
        </Tabs.Content>
    );
}

const NOTES_BINDING = { action: "notes", kind: "action" } as const;
const CLOSE_BINDING = { action: "close", kind: "action" } as const;
const WIDE_INSPECTOR_MEDIA_QUERY = "(min-width: 80rem)";

type InspectorResponsiveMode = "narrow" | "wide";

interface PendingInspectorScrollRestoration {
    readonly acceptsUserScrollReplacement: boolean;
    readonly frame: number;
    readonly mode: InspectorResponsiveMode;
    readonly root: HTMLElement;
}

interface SuppressedInspectorScroll {
    readonly mode: InspectorResponsiveMode;
    readonly root: HTMLElement;
    readonly scrollTop: number;
}

function inspectorResponsiveMode(mediaQuery: MediaQueryList): InspectorResponsiveMode {
    return mediaQuery.matches ? "wide" : "narrow";
}

function maximumScrollTop(element: HTMLElement): number {
    return Math.max(0, element.scrollHeight - element.clientHeight);
}

/** The stable transaction identity and values rendered by the inspector. */
export interface TransactionInspectorTransaction {
    readonly id: string;
    readonly notes: string;
    readonly automation?: TransactionInspectorAutomationContext;
}

export interface TransactionInspectorProps {
    /** The workspace controller that owns inspector focus and active-row identity. */
    readonly controller: TransactionGridWorkspaceController;
    /** Whether the persistent inspector subtree is exposed to layout and accessibility. */
    readonly open: boolean;
    /** The canonical active transaction, or `null` before the first grid focus. */
    readonly transaction: TransactionInspectorTransaction | null;
    /** Applies each Notes input event immediately at the transaction mutation boundary. */
    readonly onNotesChange: (transactionId: TransactionId, notes: string) => void;
    /** Persists an inside-the-inspector close after the controller restores grid focus. */
    readonly onRequestClose: () => void;
    /** Optional classes applied to the stable complementary landmark. */
    readonly className?: string;
    readonly dock?: { collapsed: boolean; automationPending?: boolean; onToggle: () => void };
}

/** Persistent, nonmodal details surface for the canonical active transaction. */
export function TransactionInspector({
    className,
    dock,
    controller,
    onNotesChange,
    onRequestClose,
    open,
    transaction
}: TransactionInspectorProps) {
    const typing = useTypingSync();
    const transactionOwner = transaction == null ? null : asTransactionId(transaction.id);
    const inspectorRootRef = useRef<HTMLElement | null>(null);
    const inspectorOpenRef = useRef(open);
    const inspectorMediaQueryRef = useRef<MediaQueryList | null>(null);
    const inspectorResponsiveModeRef = useRef<InspectorResponsiveMode>("narrow");
    const desiredScrollTopRef = useRef(0);
    const maximumScrollTopRef = useRef(0);
    const restoreScrollFrameRef = useRef<PendingInspectorScrollRestoration | null>(null);
    const scheduleScrollRestorationRef = useRef<
        ((acceptsUserScrollReplacement?: boolean) => void) | null
    >(null);
    const suppressedScrollRef = useRef<SuppressedInspectorScroll | null>(null);
    const notesRegistration = useMemo<TransactionInspectorBindingRegistration | null>(
        () => (transactionOwner == null ? null : { binding: NOTES_BINDING, transactionOwner }),
        [transactionOwner]
    );
    const closeRegistration = useMemo<TransactionInspectorBindingRegistration | null>(
        () => (transactionOwner == null ? null : { binding: CLOSE_BINDING, transactionOwner }),
        [transactionOwner]
    );
    const registerRoot = useCallback(
        (element: HTMLElement | null) => {
            if (element == null) return;
            inspectorRootRef.current = element;
            const unregister = controller.registerInspectorRoot(element);
            return () => {
                unregister();
                if (inspectorRootRef.current === element) inspectorRootRef.current = null;
            };
        },
        [controller]
    );
    const registerHeading = useCallback(
        (element: HTMLHeadingElement | null) => {
            if (element == null) return;
            return controller.registerInspectorHeading(element);
        },
        [controller]
    );
    const registerNotes = useCallback(
        (element: HTMLTextAreaElement | null) => {
            if (element == null || notesRegistration == null) return;
            return controller.registerInspectorControl(notesRegistration, element);
        },
        [controller, notesRegistration]
    );
    const registerClose = useCallback(
        (element: HTMLButtonElement | null) => {
            if (element == null || closeRegistration == null) return;
            return controller.registerInspectorControl(closeRegistration, element);
        },
        [closeRegistration, controller]
    );
    const handleFocusCapture = useCallback(
        (event: React.FocusEvent<HTMLElement>) => {
            controller.enterInspector(event.target);
        },
        [controller]
    );
    const handleBlurCapture = useCallback(
        (event: React.FocusEvent<HTMLElement>) => {
            controller.handleInspectorFocusOut(
                event.relatedTarget,
                event.currentTarget.ownerDocument
            );
        },
        [controller]
    );
    const handleScroll = useCallback((event: React.UIEvent<HTMLElement>) => {
        const inspector = event.currentTarget;
        const mediaQuery = inspectorMediaQueryRef.current;
        if (!inspectorOpenRef.current || mediaQuery == null) return;
        const mode = inspectorResponsiveMode(mediaQuery);
        if (mode !== inspectorResponsiveModeRef.current) return;
        const pending = restoreScrollFrameRef.current;
        if (pending != null) {
            if (
                pending.root !== inspector ||
                pending.mode !== mode ||
                !pending.acceptsUserScrollReplacement
            ) {
                return;
            }
            const maximum = maximumScrollTop(inspector);
            const normalizedScrollTop = Math.min(Math.max(0, inspector.scrollTop), maximum);
            const expectedScrollTop = Math.min(desiredScrollTopRef.current, maximum);
            maximumScrollTopRef.current = maximum;
            if (normalizedScrollTop === expectedScrollTop) return;
            window.cancelAnimationFrame(pending.frame);
            restoreScrollFrameRef.current = null;
            suppressedScrollRef.current = null;
            desiredScrollTopRef.current = normalizedScrollTop;
            return;
        }
        const suppressed = suppressedScrollRef.current;
        if (suppressed != null) {
            suppressedScrollRef.current = null;
            if (
                suppressed.root === inspector &&
                suppressed.mode === mode &&
                suppressed.scrollTop === inspector.scrollTop
            ) {
                return;
            }
        }
        const maximum = maximumScrollTop(inspector);
        const previousMaximum = maximumScrollTopRef.current;
        maximumScrollTopRef.current = maximum;
        if (
            maximum === 0 ||
            (maximum !== previousMaximum &&
                inspector.scrollTop === Math.min(desiredScrollTopRef.current, maximum))
        ) {
            scheduleScrollRestorationRef.current?.();
            return;
        }
        desiredScrollTopRef.current = inspector.scrollTop;
    }, []);
    useEffect(() => {
        const wasOpen = inspectorOpenRef.current;
        inspectorOpenRef.current = open;
        if (open && !wasOpen) scheduleScrollRestorationRef.current?.(false);
    }, [open]);
    useEffect(() => {
        if (typeof window.matchMedia !== "function") return;
        const mediaQuery = window.matchMedia(WIDE_INSPECTOR_MEDIA_QUERY);
        inspectorMediaQueryRef.current = mediaQuery;
        inspectorResponsiveModeRef.current = inspectorResponsiveMode(mediaQuery);

        const cancelPendingRestoration = (): void => {
            suppressedScrollRef.current = null;
            const pending = restoreScrollFrameRef.current;
            if (pending == null) return;
            window.cancelAnimationFrame(pending.frame);
            restoreScrollFrameRef.current = null;
        };
        const scheduleScrollRestoration = (acceptsUserScrollReplacement = true): void => {
            cancelPendingRestoration();
            const mode = inspectorResponsiveMode(mediaQuery);
            const root = inspectorRootRef.current;
            if (!inspectorOpenRef.current || root == null || !root.isConnected) return;

            const frame = window.requestAnimationFrame(() => {
                const pending = restoreScrollFrameRef.current;
                if (pending?.frame !== frame) return;
                restoreScrollFrameRef.current = null;
                const currentRoot = inspectorRootRef.current;
                if (
                    !inspectorOpenRef.current ||
                    currentRoot !== pending.root ||
                    !currentRoot.isConnected ||
                    inspectorResponsiveMode(mediaQuery) !== pending.mode
                ) {
                    return;
                }
                const maximum = maximumScrollTop(currentRoot);
                const appliedScrollTop = Math.min(desiredScrollTopRef.current, maximum);
                maximumScrollTopRef.current = maximum;
                currentRoot.scrollTop = appliedScrollTop;
                suppressedScrollRef.current = {
                    mode: pending.mode,
                    root: currentRoot,
                    scrollTop: appliedScrollTop
                };
            });
            restoreScrollFrameRef.current = {
                acceptsUserScrollReplacement,
                frame,
                mode,
                root
            };
        };
        const handleResponsiveChange = (): void => {
            inspectorResponsiveModeRef.current = inspectorResponsiveMode(mediaQuery);
            scheduleScrollRestoration(false);
        };

        scheduleScrollRestorationRef.current = scheduleScrollRestoration;
        mediaQuery.addEventListener("change", handleResponsiveChange);
        return () => {
            mediaQuery.removeEventListener("change", handleResponsiveChange);
            cancelPendingRestoration();
            if (scheduleScrollRestorationRef.current === scheduleScrollRestoration) {
                scheduleScrollRestorationRef.current = null;
            }
            if (inspectorMediaQueryRef.current === mediaQuery) {
                inspectorMediaQueryRef.current = null;
            }
        };
    }, []);
    useEffect(() => {
        const root = inspectorRootRef.current;
        if (root == null) return;
        const scheduleScrollRestoration = (): void => scheduleScrollRestorationRef.current?.();
        const resizeObserver =
            typeof ResizeObserver === "function"
                ? new ResizeObserver(scheduleScrollRestoration)
                : null;
        const observeCurrentLayout = (): void => {
            resizeObserver?.observe(root);
            for (const descendant of root.querySelectorAll<HTMLElement>("*")) {
                resizeObserver?.observe(descendant);
            }
        };
        const mutationObserver = new MutationObserver(() => {
            observeCurrentLayout();
            scheduleScrollRestoration();
        });

        observeCurrentLayout();
        mutationObserver.observe(root, { childList: true, subtree: true });
        window.addEventListener("resize", scheduleScrollRestoration);
        return () => {
            window.removeEventListener("resize", scheduleScrollRestoration);
            mutationObserver.disconnect();
            resizeObserver?.disconnect();
        };
    }, []);
    const closeFromInspector = useCallback(() => {
        const returnedToGrid = controller.closeInspector();
        if (!returnedToGrid) controller.setInspectorPanelOpen(false);
        onRequestClose();
    }, [controller, onRequestClose]);
    const handleKeyDown = useCallback(
        (event: React.KeyboardEvent<HTMLElement>) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            closeFromInspector();
        },
        [closeFromInspector]
    );

    return (
        <Tabs.Root
            asChild
            value={section}
            onValueChange={(value) => {
                if (value !== "Notes" && value !== "Automation") return;
                setSection(value);
                if (dock?.collapsed) dock.onToggle();
                if (inspectorRootRef.current) inspectorRootRef.current.scrollTop = 0;
            }}
        >
            <aside
                ref={registerRoot}
                aria-labelledby="transaction-inspector-title"
                className={cn(
                    "bg-background border-border h-full min-h-0 min-w-0 overflow-y-auto border-t md:rounded-lg md:border",
                    "xl:h-auto xl:w-[clamp(22rem,30vw,30rem)]",
                    dock && "scroll-pt-[52px] overscroll-contain",
                    dock?.collapsed && "overflow-hidden [&>:not(:first-child)]:hidden",
                    className
                )}
                data-testid="transaction-inspector"
                data-transaction-owner={transactionOwner ?? undefined}
                hidden={!open}
                id="transaction-inspector"
                onBlurCapture={handleBlurCapture}
                onFocusCapture={handleFocusCapture}
                onKeyDown={handleKeyDown}
                onScroll={handleScroll}
                role="complementary"
            >
                <div
                    data-testid="transaction-inspector-header"
                    className="bg-muted/30 border-border max-md:bg-background flex items-center gap-3 border-b px-4 py-2 max-md:sticky max-md:top-0 max-md:z-10 max-md:h-[50px] max-md:gap-1 max-md:px-2 max-md:py-0"
                >
                    <h2
                        ref={registerHeading}
                        className="min-w-0 flex-1 text-sm font-semibold max-md:sr-only"
                        data-testid="transaction-inspector-title"
                        id="transaction-inspector-title"
                        tabIndex={-1}
                    >
                        Transaction inspector
                    </h2>
                    {dock && (
                        <>
                            <Tabs.List
                                aria-label="Inspector section"
                                className="mr-auto flex h-full min-w-0 flex-1 items-stretch gap-1"
                            >
                                {sections.map((name) => (
                                    <Tabs.Trigger
                                        key={name}
                                        value={name}
                                        className="text-muted-foreground hover:text-foreground hover:bg-foreground/10 data-[state=active]:text-foreground focus-visible:ring-ring relative min-w-0 flex-1 cursor-pointer text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset data-[state=active]:after:absolute data-[state=active]:after:inset-x-2 data-[state=active]:after:bottom-0 data-[state=active]:after:h-[3px] data-[state=active]:after:rounded-t data-[state=active]:after:bg-violet-500 dark:data-[state=active]:after:bg-violet-400"
                                        onClick={() => {
                                            if (dock.collapsed && name === section) dock.onToggle();
                                        }}
                                    >
                                        {name}
                                        {name === "Automation" && dock.automationPending && (
                                            <>
                                                {" "}
                                                <span
                                                    role="img"
                                                    aria-label="Suggestion waiting"
                                                    className="ml-1 inline-block size-2 rounded-full bg-violet-600 align-middle dark:bg-violet-400"
                                                />
                                            </>
                                        )}
                                    </Tabs.Trigger>
                                ))}
                            </Tabs.List>
                            <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="size-[44px]"
                                aria-label={
                                    dock.collapsed ? "Expand inspector" : "Collapse inspector"
                                }
                                aria-expanded={!dock.collapsed}
                                onClick={dock.onToggle}
                            >
                                <ChevronUp className={dock.collapsed ? "" : "rotate-180"} />
                            </Button>
                        </>
                    )}
                </div>
                <Button
                    ref={registerClose}
                    aria-label="Close transaction inspector"
                    className="text-muted-foreground shrink-0"
                    data-inspector-action="close"
                    data-transaction-owner={transactionOwner ?? undefined}
                    onClick={closeFromInspector}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                >
                    <X className="size-4" />
                </Button>
            </div>

            {transaction == null || transactionOwner == null ? (
                <div className="flex min-h-48 items-center justify-center px-6 py-8 text-center">
                    <p className="text-muted-foreground max-w-56 text-sm">
                        Focus a transaction cell to inspect its details.
                    </p>
                </div>
            ) : (
                <div className="space-y-6 p-4">
                    <section aria-labelledby="transaction-inspector-notes-title">
                        <label
                            className="text-sm font-medium"
                            htmlFor="transaction-inspector-notes"
                            id="transaction-inspector-notes-title"
                        >
                            Notes
                        </label>
                        <Textarea
                            ref={registerNotes}
                            className="mt-2 min-h-28 resize-y"
                            data-inspector-action="notes"
                            data-testid="notes-editable"
                            data-transaction-owner={transactionOwner}
                            id="transaction-inspector-notes"
                            onChange={(event) => {
                                const notes = event.currentTarget.value;
                                typing.update(() => onNotesChange(transactionOwner, notes));
                            }}
                            onBlur={typing.flush}
                            placeholder="Add notes or a memo..."
                            value={transaction.notes}
                        />
                    </section>

                    <section
                        aria-labelledby="transaction-inspector-automation-title"
                        className="border-border border-t pt-4"
                        data-inspector-action="automation"
                        data-testid="transaction-inspector-automation-section"
                        data-transaction-owner={transactionOwner}
                    >
                        <X className="size-4" />
                    </Button>
                </div>

                {transaction == null || transactionOwner == null ? (
                    <InspectorPanel name={section} mobile={dock != null}>
                        <div className="flex items-center justify-center px-6 py-3 text-center md:min-h-48 md:py-8">
                            <p className="text-muted-foreground max-w-56 text-sm">
                                Focus a transaction cell to inspect its details.
                            </p>
                        </div>
                    </InspectorPanel>
                ) : (
                    <div className="space-y-2 px-3 py-2 md:space-y-4 md:p-4">
                        <InspectorPanel name="Notes" mobile={dock != null}>
                            <section aria-labelledby="transaction-inspector-notes-title">
                                <label
                                    className="text-sm font-semibold max-md:sr-only"
                                    htmlFor="transaction-inspector-notes"
                                    id="transaction-inspector-notes-title"
                                >
                                    Notes
                                </label>
                                <Textarea
                                    ref={registerNotes}
                                    rows={1}
                                    className="min-h-0 resize-none leading-5 md:mt-2"
                                    data-inspector-action="notes"
                                    data-testid="notes-editable"
                                    data-transaction-owner={transactionOwner}
                                    id="transaction-inspector-notes"
                                    onChange={(event) =>
                                        onNotesChange(transactionOwner, event.currentTarget.value)
                                    }
                                    placeholder="Add notes…"
                                    value={transaction.notes}
                                />
                            </section>
                        </InspectorPanel>

                        <InspectorPanel name="Automation" mobile={dock != null}>
                            <section
                                aria-labelledby="transaction-inspector-automation-title"
                                className="border-border md:border-t md:pt-4 max-md:[&_h3]:sr-only"
                                data-inspector-action="automation"
                                data-testid="transaction-inspector-automation-section"
                                data-transaction-owner={transactionOwner}
                            >
                                {transaction.automation != null ? (
                                    // Renders the heading itself: it is the cards' registered focus anchor.
                                    <TransactionInspectorAutomation
                                        context={transaction.automation}
                                        controller={controller}
                                        transactionId={transactionOwner}
                                    />
                                ) : (
                                    <div className="space-y-3">
                                        <h3
                                            className="text-sm font-semibold"
                                            id="transaction-inspector-automation-title"
                                        >
                                            Automation
                                        </h3>
                                        <p className="text-muted-foreground text-sm">
                                            Automation is unavailable for this transaction.
                                        </p>
                                    </div>
                                )}
                            </section>
                        </InspectorPanel>
                    </div>
                )}
            </aside>
        </Tabs.Root>
    );
}
