"use client";

import { Loader2 } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { AuroraBackground, StarField } from "./AuroraBackground";
import { createIrisRenderer } from "./monolith";

export type UnlockStage = "pending" | "ready" | "closing";

export function UnlockAnimation({ stage, finish }: { stage: UnlockStage; finish: () => void }) {
    const overlay = useRef<HTMLDivElement>(null);
    const sky = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const progress = useRef(0);
    const renderer = useRef<ReturnType<typeof createIrisRenderer> | null>(null);

    useLayoutEffect(() => {
        const panel = overlay.current;
        const backdrop = sky.current;
        const surface = canvas.current;
        if (!surface || !panel || !backdrop) return;
        const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
        const context = motion.matches ? null : surface.getContext("2d");
        if (!context) {
            panel.style.background = "#030717";
            if (stage !== "pending") finish();
            return;
        }
        const render = (renderer.current ??= createIrisRenderer(context));
        // Once the iris is partway open, hold over an opaque centre until the
        // decrypted document is mounted. No timer determines when data can appear.
        const target = stage === "pending" ? 0.57 : stage === "ready" ? 1 : 0;
        const start = progress.current;
        const speed = stage === "closing" ? 350 : 720;
        let frame = 0;
        const started = performance.now();
        function draw() {
            if (!surface || !panel || !backdrop) return;
            const { clientWidth: width, clientHeight: height } = surface;
            if (!width || !height) return;
            const ratio = Math.min(devicePixelRatio, 1.5);
            if (surface.width !== Math.round(width * ratio))
                surface.width = Math.round(width * ratio);
            if (surface.height !== Math.round(height * ratio))
                surface.height = Math.round(height * ratio);
            const { radius, skyScale, starScale, opacity } = render(
                progress.current,
                width,
                height
            );
            panel.style.opacity = String(opacity);
            backdrop.style.maskImage =
                "radial-gradient(circle,transparent " +
                Math.round(radius - 2) +
                "px,black " +
                Math.round(radius - 1) +
                "px)";
            backdrop.style.setProperty("--sky-scale", String(skyScale));
            backdrop.style.setProperty("--star-scale", String(starScale));
        }
        function tick(now: number) {
            const travel = Math.max(0, now - started) / speed;
            progress.current =
                target < start
                    ? Math.max(target, start - travel)
                    : Math.min(target, start + travel);
            draw();
            if (progress.current !== target) frame = requestAnimationFrame(tick);
            else if (stage !== "pending") finish();
        }
        tick(started);
        window.addEventListener("resize", draw);
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener("resize", draw);
        };
    }, [stage, finish]);
    return (
        <div
            ref={overlay}
            data-testid="unlock-transition"
            data-stage={stage}
            className="fixed inset-0 isolate z-[100] overflow-hidden"
            role="status"
        >
            {stage !== "ready" && <div className="absolute inset-0 bg-[#030717]" />}
            <div aria-hidden ref={sky} className="absolute inset-0 overflow-hidden bg-[#030717]">
                <div className="absolute inset-0 opacity-75 motion-safe:scale-(--sky-scale)">
                    <AuroraBackground
                        isAnimating={true}
                        intensity={0.6}
                        containerClassName="dark [&>div:first-child]:hidden"
                    />
                </div>
                <div className="absolute inset-0 motion-safe:scale-(--star-scale)">
                    <StarField />
                </div>
            </div>
            <canvas
                aria-hidden
                ref={canvas}
                className="absolute inset-0 size-full motion-reduce:hidden"
            />
            {stage === "pending" && (
                <div className="absolute inset-0 flex items-center justify-center text-slate-200">
                    <Loader2
                        aria-hidden
                        className="size-6 motion-safe:[animation:spin_1s_linear_infinite,unlock-wait_150ms_360ms_forwards] motion-safe:opacity-0"
                    />
                    <span className="motion-safe:sr-only">Opening your vault…</span>
                </div>
            )}
        </div>
    );
}
