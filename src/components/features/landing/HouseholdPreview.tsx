"use client";

import {
    Check,
    ChevronDown,
    FileSpreadsheet,
    FileUp,
    House,
    MousePointer2,
    Pause,
    Play,
    Scale,
    WandSparkles
} from "lucide-react";
import type { Ref } from "react";

import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { cn } from "@/lib/utils";

import { useHouseholdAnimation } from "./household-animation";

const groceries = {
    merchant: "Fresh Market",
    tag: "Groceries",
    alex: 60,
    colour: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
};
const power = {
    merchant: "City Power",
    tag: "Electricity",
    alex: 50,
    colour: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
};

const purchases = [
    { ...groceries, amount: 120, payer: "Alex", tagged: 7000, split: 9500 },
    { ...power, amount: 90, payer: "Alex", tagged: 10500, split: 12900 },
    { ...groceries, amount: 40, payer: "Sam", tagged: 22200, split: 22900 },
    { ...power, amount: 36, payer: "Sam", tagged: 22500, split: 23200 },
    { ...groceries, amount: 20, payer: "Sam", tagged: 22800, split: 23500 }
] as const;

function Cursor({
    name,
    cursorRef,
    dragging,
    visible,
    click
}: {
    name: "Alex" | "Sam";
    cursorRef: Ref<HTMLSpanElement>;
    dragging: boolean;
    visible: boolean;
    click: boolean;
}) {
    return (
        <span
            ref={cursorRef}
            aria-hidden="true"
            className={cn(
                "absolute top-[16%] left-[81%] z-20 flex origin-top-left items-start transition-opacity",
                !visible && "opacity-0",
                click && "scale-90"
            )}
        >
            <MousePointer2
                className={cn(
                    "size-5 stroke-white drop-shadow",
                    name === "Alex" ? "fill-violet-600" : "fill-cyan-700"
                )}
            />
            <span
                className={cn(
                    "mt-3 -ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white shadow ring-1 ring-white sm:text-xs",
                    name === "Alex" ? "bg-violet-600" : "bg-cyan-700"
                )}
            >
                {name}
            </span>
            {dragging && (
                <span className="absolute right-full bottom-2 flex -rotate-6 items-center gap-1 rounded-lg border border-violet-200 bg-white px-2 py-2 text-xs font-semibold whitespace-nowrap text-slate-900 shadow-lg sm:px-3 sm:text-sm">
                    <FileSpreadsheet className="size-5 text-emerald-700" />
                    {name}.csv
                </span>
            )}
        </span>
    );
}

export function HouseholdPreview() {
    const hydrated = useIsHydrated();
    const { time, playing, toggle, alexCursor, samCursor } = useHouseholdAnimation();
    const firstDrop = time < 2800;
    const secondDrop = time >= 18000 && time < 21100;
    const ruleSaved = time >= 16000;
    const editingTag = time >= 4500 && time < 7000 ? 0 : time >= 8400 && time < 10500 ? 1 : null;
    const editingSplit = time >= 8100 && time < 9500 ? 0 : time >= 11400 && time < 12900 ? 1 : null;
    const settled = time >= 23500;
    const contributions = purchases
        .filter((purchase) => time >= purchase.split)
        .map((purchase) => ({
            ...purchase,
            share:
                (purchase.amount *
                    (purchase.payer === "Alex" ? 100 - purchase.alex : -purchase.alex)) /
                100
        }));
    const balance = contributions.reduce((sum, purchase) => sum + purchase.share, 0);

    return (
        <figure className="bg-card text-card-foreground mx-auto w-full max-w-xl min-w-0 overflow-hidden rounded-2xl border shadow-xl shadow-violet-900/10">
            <figcaption className="flex items-center justify-between gap-2 px-4 py-3 sm:px-5 sm:py-4">
                <span className="flex items-center gap-2 text-sm font-semibold sm:text-base">
                    <House
                        className="size-5 text-violet-600 dark:text-violet-400"
                        aria-hidden="true"
                    />
                    Our household
                    <span className="sr-only"> sample vault</span>
                </span>
                <span
                    aria-hidden="true"
                    className="[&>span]:ring-card ml-auto flex -space-x-1.5 text-xs font-semibold [&>span]:grid [&>span]:size-7 [&>span]:place-items-center [&>span]:rounded-full [&>span]:ring-2"
                >
                    <span className="bg-violet-100 text-violet-800">A</span>
                    <span className="bg-cyan-100 text-cyan-900">S</span>
                </span>
                <button
                    type="button"
                    disabled={!hydrated}
                    aria-label={playing ? "Pause household preview" : "Play household preview"}
                    onClick={toggle}
                    className="hover:bg-muted -my-2 -mr-2 grid size-10 shrink-0 cursor-pointer place-items-center rounded-full focus-visible:outline-2"
                >
                    {playing ? (
                        <Pause aria-hidden="true" className="size-4" />
                    ) : (
                        <Play aria-hidden="true" className="size-4" />
                    )}
                </button>
            </figcaption>
            <div className="relative">
                <table className="w-full table-fixed text-center text-[11px] tabular-nums sm:text-sm">
                    <caption className="sr-only">Paid transactions and each person’s share</caption>
                    <thead className="bg-muted/60 text-muted-foreground border-y sm:text-xs [&_th]:h-8 [&_th]:font-medium">
                        <tr>
                            <th scope="col" className="w-[30%] pl-2 text-left sm:pl-5">
                                Transaction
                            </th>
                            <th scope="col" className="w-[26%]">
                                Tag
                            </th>
                            <th scope="col" className="w-[12%]">
                                Alex
                            </th>
                            <th scope="col" className="w-[12%]">
                                Sam
                            </th>
                            <th scope="col" className="pr-2 text-right sm:pr-5">
                                Amount
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y">
                        {purchases.map((purchase, index) => {
                            const imported = !firstDrop && (index < 2 || time >= 21100);
                            const tagged = time >= purchase.tagged;
                            const split = time >= purchase.split;
                            const query =
                                index === 0
                                    ? "Gro".slice(0, Math.floor((time - 4500) / 350))
                                    : "Ele".slice(0, Math.floor((time - 8400) / 300));
                            const typing = editingSplit === index;
                            return (
                                <tr
                                    key={purchase.amount}
                                    className={cn(
                                        "h-16",
                                        index >= 2 && imported && !settled && "bg-emerald-500/5"
                                    )}
                                >
                                    {imported ? (
                                        <>
                                            <th
                                                scope="row"
                                                className="pl-2 text-left font-medium sm:pl-5"
                                            >
                                                {purchase.merchant}
                                                <span className="text-muted-foreground block text-[10px] font-normal sm:text-xs">
                                                    Paid by {purchase.payer}
                                                </span>
                                            </th>
                                            <td className="relative">
                                                {editingTag === index ? (
                                                    <>
                                                        <span className="bg-card block rounded border border-violet-500 py-1 pl-1 text-left">
                                                            {query}
                                                            <span className="border-l-2 border-violet-500" />
                                                        </span>
                                                        <span className="bg-card absolute top-[75%] left-0 z-10 flex w-max items-center gap-1 rounded-lg border p-1 shadow-lg">
                                                            <span
                                                                className={cn(
                                                                    "rounded px-1 py-1",
                                                                    purchase.colour
                                                                )}
                                                            >
                                                                {purchase.tag}
                                                            </span>
                                                            <Check className="size-3 text-violet-600" />
                                                        </span>
                                                    </>
                                                ) : tagged ? (
                                                    <span
                                                        className={cn(
                                                            "inline-block rounded-md px-1 py-1 text-[10px] font-semibold sm:px-2 sm:text-xs",
                                                            purchase.colour
                                                        )}
                                                    >
                                                        {purchase.tag}
                                                    </span>
                                                ) : (
                                                    <span className="text-muted-foreground rounded border border-dashed px-1 py-1">
                                                        + Tag
                                                    </span>
                                                )}
                                            </td>
                                            <td className={cn(typing && "bg-cyan-500/10")}>
                                                {typing ? (
                                                    <span className="bg-card block rounded border border-cyan-600 py-1">
                                                        {String(purchase.alex).slice(
                                                            0,
                                                            Math.floor(
                                                                (time -
                                                                    (index === 0 ? 8100 : 11400)) /
                                                                    400
                                                            )
                                                        )}
                                                        <span className="border-l border-cyan-600" />
                                                        %
                                                    </span>
                                                ) : split ? (
                                                    purchase.alex + "%"
                                                ) : (
                                                    "—"
                                                )}
                                            </td>
                                            <td>{split ? 100 - purchase.alex + "%" : "—"}</td>
                                            <td className="pr-2 text-right font-medium sm:pr-5">
                                                ${purchase.amount}.00
                                            </td>
                                        </>
                                    ) : (
                                        <td colSpan={5} />
                                    )}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                <div className="pointer-events-none absolute inset-x-0 top-8 bottom-0">
                    {(firstDrop || secondDrop) && (
                        <div
                            className={cn(
                                "absolute inset-x-3 bottom-3 flex items-end justify-center gap-2 rounded-xl border-2 border-dashed pb-4 text-sm font-medium",
                                firstDrop
                                    ? "top-3 border-violet-400 bg-violet-500/5 text-violet-700 dark:text-violet-200"
                                    : "top-[44%] border-cyan-500 bg-cyan-500/5 text-cyan-800 dark:text-cyan-200"
                            )}
                        >
                            <FileUp className="size-5" />
                            Drop statement here
                        </div>
                    )}
                    {time >= 13500 && time < 18000 && (
                        <div className="bg-card absolute top-[42%] left-1/2 flex w-max -translate-x-1/2 items-center gap-2 rounded-lg border px-3 py-3 text-xs font-semibold shadow-md sm:text-sm">
                            {ruleSaved ? (
                                <Check className="size-4 text-emerald-600" />
                            ) : (
                                <WandSparkles className="size-4 text-violet-600" />
                            )}
                            {ruleSaved
                                ? "Rules saved for matching purchases"
                                : "Save tags and splits as rules"}
                        </div>
                    )}
                    <Cursor
                        name="Alex"
                        cursorRef={alexCursor}
                        dragging={firstDrop}
                        visible={time < 17500}
                        click={editingTag !== null || (time >= 15700 && time < 16100)}
                    />
                    <Cursor
                        name="Sam"
                        cursorRef={samCursor}
                        dragging={secondDrop}
                        visible={time >= 6200 && time < 22200}
                        click={editingSplit !== null}
                    />
                </div>
            </div>
            <div className="grid grid-cols-2 gap-3 border-t px-3 py-3 sm:px-5">
                {[groceries, power].map((category, index) => (
                    <div
                        key={category.tag}
                        className="flex items-center justify-between gap-1 text-xs"
                    >
                        <span className="flex items-center gap-1">
                            {ruleSaved && (
                                <WandSparkles
                                    aria-label="Saved rule"
                                    className="size-3 text-violet-600"
                                />
                            )}
                            {category.tag}
                        </span>
                        <svg
                            aria-hidden="true"
                            viewBox="0 0 80 22"
                            className={cn(
                                "w-10 sm:w-20",
                                index === 0 ? "text-emerald-600" : "text-amber-600"
                            )}
                            fill="none"
                        >
                            <path d="M2 18 H78" stroke="currentColor" opacity=".2" />
                            <path
                                d={
                                    index === 0
                                        ? "M2 18 L14 15 L22 17 L32 7 L42 13 L50 12 L60 16 L70 5 L78 3"
                                        : "M2 16 L13 17 L21 8 L30 15 L40 12 L51 4 L60 11 L68 9 L78 6"
                                }
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                pathLength="1"
                                strokeDasharray="1"
                                strokeDashoffset={
                                    time < (index === 0 ? 7000 : 10500)
                                        ? 1
                                        : time < 22200
                                          ? 0.45
                                          : 0
                                }
                                className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000"
                            />
                        </svg>
                    </div>
                ))}
            </div>
            <details
                onToggle={(event) => {
                    if (event.currentTarget.open && playing) toggle();
                }}
                className="group border-t bg-violet-50 text-sm text-violet-950 dark:bg-violet-950 dark:text-violet-100"
            >
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-4 font-semibold focus-visible:outline-2 focus-visible:-outline-offset-4 sm:px-5 sm:text-base [&::-webkit-details-marker]:hidden">
                    <Scale aria-hidden="true" className="size-5" />
                    {balance === 0 ? "Household balance" : "Sam owes Alex"}
                    <span className="ml-auto tabular-nums">${balance}.00</span>
                    <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
                </summary>
                <div className="px-4 pb-4 leading-6 sm:px-5">
                    {balance === 0 && <p>Split a purchase to see each person’s share.</p>}
                    {contributions.map((purchase) => (
                        <p key={purchase.amount} className="flex justify-between gap-1">
                            <span>
                                {purchase.payer === "Alex" ? "Sam’s" : "Alex’s"} share of $
                                {purchase.amount} at {purchase.merchant}
                            </span>
                            <span className="tabular-nums">
                                {purchase.payer === "Alex" ? "+" : "−"}${Math.abs(purchase.share)}
                            </span>
                        </p>
                    ))}
                </div>
            </details>
        </figure>
    );
}
