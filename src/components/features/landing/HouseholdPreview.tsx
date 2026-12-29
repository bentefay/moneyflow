"use client";

import { ChevronDown, House, MousePointer2, Pause, Play, Scale, WandSparkles } from "lucide-react";
import { useEffect, useState } from "react";

import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { cn } from "@/lib/utils";

const purchases = [
    {
        description: "Fresh Market",
        tag: "Groceries",
        line: "text-emerald-600 dark:text-emerald-400",
        colour: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
        payer: "Alex",
        alex: "60%",
        sam: "40%",
        amount: "$120.00"
    },
    {
        description: "City Power",
        tag: "Electricity",
        line: "text-amber-600 dark:text-amber-400",
        colour: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
        payer: "Alex",
        alex: "50%",
        sam: "50%",
        amount: "$90.00"
    },
    {
        description: "Home Fibre",
        tag: "Internet",
        line: "text-sky-600 dark:text-sky-400",
        colour: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
        payer: "Sam",
        alex: "50%",
        sam: "50%",
        amount: "$60.00"
    },
    {
        description: "Olive Kitchen",
        tag: "Dining out",
        line: "text-violet-600 dark:text-violet-400",
        colour: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200",
        payer: "Sam",
        alex: "50%",
        sam: "50%",
        amount: "$48.00"
    }
] as const;

const scenes = [
    { id: "overview", text: "Alex and Sam edit together in real time" },
    { id: "start", text: "Alex and Sam pick their first transactions" },
    { id: "first", text: "Alex tags groceries. Sam tags internet." },
    { id: "second", text: "They tag electricity and dining out" },
    { id: "split", text: "Alex takes 60% of groceries, Sam takes 40%" },
    { id: "save", text: "Alex saves a rule for Fresh Market" },
    { id: "apply", text: "Next import: Fresh Market gets the Groceries tag automatically" }
] as const;

type Scene = (typeof scenes)[number]["id"];

function Editor({ alex, scene }: { alex: boolean; scene: Scene }) {
    const onSplit = scene === "split";
    const onSecondRow = scene === "second";
    const hidden = scene === "overview" || scene === "apply" || (!alex && scene === "save");
    const tagRow = alex ? "top-[14%]" : "top-[64%]";
    const secondRow = alex ? "top-[39%]" : "top-[89%]";
    const splitColumn = alex ? "left-[46%] sm:left-[59%]" : "left-[61%] sm:left-[72%]";
    return (
        <span
            aria-hidden="true"
            className={cn(
                "pointer-events-none absolute flex items-start transition-all duration-700 ease-in-out",
                alex ? "text-violet-600 dark:text-violet-400" : "text-cyan-700 dark:text-cyan-400",
                hidden ? "opacity-0" : "opacity-100",
                onSplit ? splitColumn : "left-[28%] sm:left-[44%]",
                onSplit ? "top-[16%]" : onSecondRow ? secondRow : tagRow
            )}
        >
            <MousePointer2 className="size-4 fill-current stroke-white drop-shadow" />
            <span
                className={cn(
                    "mt-2 -ml-1 grid size-5 place-items-center rounded-full text-xs font-bold text-white shadow ring-1 ring-white",
                    alex ? "bg-violet-600" : "bg-cyan-700"
                )}
            >
                {alex ? "A" : "S"}
            </span>
        </span>
    );
}

export function HouseholdPreview() {
    const hydrated = useIsHydrated();
    const [frame, setFrame] = useState(0);
    const { id: scene, text } = scenes[frame] ?? scenes[0];
    const [playing, setPlaying] = useState(false);

    useEffect(() => {
        const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
        if (!preference) return;
        function updateMotion() {
            setPlaying(!preference.matches);
            setFrame(0);
        }
        updateMotion();
        preference.addEventListener("change", updateMotion);
        return () => preference.removeEventListener("change", updateMotion);
    }, []);
    useEffect(() => {
        if (!playing) return;
        const timer = window.setInterval(
            () => setFrame((current) => (current + 1) % scenes.length),
            2800
        );
        return () => window.clearInterval(timer);
    }, [playing]);

    function tagged(index: number) {
        return scene !== "start" && (scene !== "first" || index % 2 === 0);
    }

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
                    onClick={() => setPlaying(!playing)}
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
                <table className="w-full text-right text-xs tabular-nums sm:text-sm [&_td]:px-1 sm:[&_td]:px-3 [&_th]:px-1 sm:[&_th]:px-3 [&_tr>:first-child]:pl-3 sm:[&_tr>:first-child]:pl-5 [&_tr>:last-child]:pr-3 sm:[&_tr>:last-child]:pr-5">
                    <caption className="sr-only">Paid transactions and each person’s share</caption>
                    <thead className="bg-muted/60 text-muted-foreground border-y text-xs [&_th]:py-2 [&_th]:font-medium">
                        <tr>
                            <th scope="col" className="text-left">
                                Transaction
                            </th>
                            <th scope="col" className="hidden text-left sm:table-cell">
                                Tag
                            </th>
                            <th scope="col">Alex</th>
                            <th scope="col">Sam</th>
                            <th scope="col">Amount</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y">
                        {purchases.map((purchase, index) => (
                            <tr
                                key={purchase.description}
                                className={cn(
                                    "transition-colors duration-500",
                                    scene === "apply" && index === 0 && "bg-emerald-500/10"
                                )}
                            >
                                <th scope="row" className="py-2 text-left font-medium sm:py-3">
                                    <span className="hidden sm:block">{purchase.description}</span>
                                    <span
                                        className={`mb-1 inline-block rounded-md px-1 py-0.5 transition-colors duration-500 sm:hidden ${tagged(index) ? purchase.colour : "bg-muted text-muted-foreground"}`}
                                    >
                                        {purchase.tag}
                                        {index === 0 && (scene === "save" || scene === "apply") && (
                                            <WandSparkles
                                                aria-hidden="true"
                                                className="ml-1 inline size-3"
                                            />
                                        )}
                                    </span>
                                    <span className="text-muted-foreground block text-xs font-normal">
                                        Paid by {purchase.payer}
                                    </span>
                                </th>
                                <td className="hidden text-left sm:table-cell">
                                    <span
                                        className={`rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors duration-500 ${tagged(index) ? purchase.colour : "bg-muted text-muted-foreground"}`}
                                    >
                                        {purchase.tag}
                                        {index === 0 && (scene === "save" || scene === "apply") && (
                                            <WandSparkles
                                                aria-hidden="true"
                                                className="ml-1 inline size-3"
                                            />
                                        )}
                                    </span>
                                </td>
                                {[purchase.alex, purchase.sam].map((share, person) => (
                                    <td
                                        key={person === 0 ? "Alex" : "Sam"}
                                        className={cn(
                                            "transition-colors duration-500",
                                            index === 0 &&
                                                scene === "split" &&
                                                (person === 0
                                                    ? "bg-violet-500/15"
                                                    : "bg-cyan-500/15")
                                        )}
                                    >
                                        {share}
                                    </td>
                                ))}
                                <td className="font-medium">{purchase.amount}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <div className="pointer-events-none absolute inset-x-0 top-8 bottom-0">
                    <Editor alex scene={scene} />
                    <Editor alex={false} scene={scene} />
                </div>
            </div>
            <div
                aria-hidden="true"
                className="grid grid-cols-4 gap-2 border-t px-2 pt-3 text-center text-[11px] font-medium sm:px-5 sm:text-xs"
            >
                {purchases.map((purchase, index) => (
                    <div key={purchase.tag}>
                        <svg
                            viewBox="0 0 80 22"
                            className={cn("mx-auto mb-1 h-5 w-full", purchase.line)}
                            fill="none"
                        >
                            <path d="M2 18 H78" stroke="currentColor" opacity=".2" />
                            <path
                                d={
                                    index % 2 === 0
                                        ? "M2 18 L14 15 L22 17 L32 7 L42 13 L50 12 L60 16 L70 5 L78 3"
                                        : "M2 16 L13 17 L21 8 L30 15 L40 12 L51 4 L60 11 L68 9 L78 6"
                                }
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                pathLength="1"
                                strokeDasharray="1"
                                strokeDashoffset={tagged(index) ? 0 : 1}
                                className="transition-[stroke-dashoffset] delay-300 duration-1000"
                            />
                        </svg>
                        {purchase.tag}
                    </div>
                ))}
            </div>
            <div className="text-muted-foreground flex min-h-16 items-center gap-2 px-3 py-2 text-xs sm:px-5 sm:text-sm">
                <WandSparkles
                    className="size-4 shrink-0 text-violet-600 dark:text-violet-400"
                    aria-hidden="true"
                />
                {text}
            </div>
            <details className="group border-t bg-violet-50 text-sm text-violet-950 dark:bg-violet-950 dark:text-violet-100">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-4 font-semibold focus-visible:outline-2 focus-visible:-outline-offset-4 sm:px-5 sm:text-base [&::-webkit-details-marker]:hidden">
                    <Scale aria-hidden="true" className="size-5" />
                    Sam owes Alex
                    <span className="ml-auto tabular-nums">$39.00</span>
                    <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
                </summary>
                <p className="px-4 pb-4 leading-6 sm:px-5">
                    Alex paid for groceries and electricity. Sam owes $48 + $45 = $93.
                    <br />
                    Sam paid for internet and dinner. Alex owes $30 + $24 = $54.
                    <br />
                    After offsetting the two, Sam owes Alex $39.
                </p>
            </details>
        </figure>
    );
}
