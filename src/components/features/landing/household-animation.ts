import { useEffect, useRef, useState } from "react";

const duration = 28500;

// Positions are percentages of the five-row grid. The third coordinate bends a
// movement away from a straight line. A pause at a destination precedes each click.
type Stop = readonly [time: number, x: number, y: number, bend?: number];
const alex: readonly Stop[] = [
    [0, 81, 16],
    [2300, 48, 48, -9],
    [2800, 48, 48],
    [4300, 47, 11, -8],
    [5700, 47, 11],
    [6600, 47, 23, 3],
    [7100, 47, 23],
    [8200, 46, 31, -3],
    [9300, 46, 31],
    [10100, 48, 43, 3],
    [10600, 48, 43],
    [12100, 19, 53, 7],
    [13900, 19, 53],
    [15500, 51, 51, -5],
    [16100, 51, 51],
    [17600, 22, 61, 5]
];
const sam: readonly Stop[] = [
    [0, 81, 53],
    [6250, 81, 53],
    [7900, 65, 11, -7],
    [9600, 65, 11],
    [11200, 65, 31, 6],
    [13000, 65, 31],
    [14800, 81, 55, 6],
    [18000, 81, 55],
    [20500, 49, 69, -9],
    [21100, 49, 69],
    [22500, 81, 83, 4]
];

function move(cursor: HTMLSpanElement | null, stops: readonly Stop[], time: number) {
    if (!cursor) return;
    const next = stops.findIndex(([at]) => at > time);
    const start = stops[next < 0 ? stops.length - 1 : Math.max(0, next - 1)];
    if (!start) return;
    const end = stops[next] ?? start;
    const progress = end === start ? 0 : (time - start[0]) / (end[0] - start[0]);
    const t = progress * progress * (3 - 2 * progress);
    const arc = (end[3] ?? 0) * Math.sin(Math.PI * t);
    cursor.style.left = `${start[1] + (end[1] - start[1]) * t + arc}%`;
    cursor.style.top = `${start[2] + (end[2] - start[2]) * t - arc / 2}%`;
}

// The cursors and the rendered cells share one clock. Pause preserves a drag
// halfway through its path, and returning to a background tab never skips edits.
export function useHouseholdAnimation() {
    const alexCursor = useRef<HTMLSpanElement>(null);
    const samCursor = useRef<HTMLSpanElement>(null);
    const elapsed = useRef(0);
    const [time, setTime] = useState(0);
    const [playing, setPlaying] = useState(false);

    useEffect(() => {
        const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
        if (!media) return;
        function reset() {
            elapsed.current = 0;
            setPlaying(!media.matches);
            setTime(media.matches ? duration : 0);
        }
        reset();
        media.addEventListener("change", reset);
        return () => media.removeEventListener("change", reset);
    }, []);

    useEffect(() => {
        if (!playing) return;
        let previous = performance.now();
        let frame: number;
        function tick(now: number) {
            elapsed.current =
                (elapsed.current + Math.max(0, Math.min(now - previous, 80))) % duration;
            previous = now;
            move(alexCursor.current, alex, elapsed.current);
            move(samCursor.current, sam, elapsed.current);
            setTime(Math.floor(elapsed.current / 100) * 100);
            frame = requestAnimationFrame(tick);
        }
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [playing]);

    return {
        alexCursor,
        samCursor,
        time,
        playing,
        toggle: () => setPlaying((current) => !current)
    };
}
