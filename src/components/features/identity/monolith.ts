// One immutable plate per sector. Positions are in units of the iris radius.
const tau = 2 * Math.PI;
const count = 9,
    pitch = tau / count,
    pin = 1.045;

function metalTexture() {
    let seed = 753;
    function random() {
        seed = (1664525 * seed + 1013904223) >>> 0;
        return seed / 4294967296;
    }
    const texture = document.createElement("canvas"),
        stone = texture.getContext("2d");
    if (!stone) return texture;
    texture.width = texture.height = 512;
    stone.fillStyle = "#101319";
    stone.fillRect(0, 0, 512, 512);
    for (let size = 8; size <= 512; size *= 2) {
        const n = document.createElement("canvas");
        n.width = n.height = size;
        const gradient = n.getContext("2d");
        if (!gradient) continue;
        const pixels = gradient.createImageData(size, size);
        for (let index = 0; index < pixels.data.length; index += 4) {
            const v = random() * 156;
            pixels.data[index] = v * 0.77;
            pixels.data[index + 1] = v * 0.9;
            pixels.data[index + 2] = v;
            pixels.data[index + 3] = 255;
        }
        gradient.putImageData(pixels, 0, 0);
        stone.globalAlpha = size === 512 ? 0.23 : size === 256 ? 0.12 : 0.045;
        stone.drawImage(n, 0, 0, 512, 512);
    }
    stone.globalAlpha = 1;
    for (let index = 0; index < 1200; index++) {
        const y = random() * 512;
        stone.fillStyle = index % 2 ? "#00060e27" : "#8495a013";
        stone.fillRect(random() * 512, y, random() ** 4 * 400, random() * 1.5);
    }

    return texture;
}
export function createIrisRenderer(context: CanvasRenderingContext2D) {
    const texture = metalTexture();
    const blade = new Path2D(
        "M -.16 0 L 1.15 0 Q 1.25 .02 1.25 .17 L 1.18 1.21 L .40 1.32 Q -.12 .67 -.16 0 Z"
    );
    function pivot(index: number, angle: number) {
        context.rotate(pitch * index - Math.PI / 2);
        context.translate(pin, 0);
        context.rotate(-angle);
        context.translate(-pin, 0);
    }
    function paint(alpha: number, fn: () => void) {
        if (alpha <= 0) return;
        context.save();
        context.globalAlpha *= alpha;
        fn();
        context.restore();
    }
    function disk(radius: number, fill: string | CanvasGradient) {
        context.beginPath();
        context.arc(0, 0, radius, 0, tau);
        context.fillStyle = fill;
        context.fill();
    }
    function drawBlade(index: number, angle: number) {
        context.save();
        // Clip the plate underneath its neighbour, including the last-to-first overlap.
        const origin = context.getTransform();
        pivot(index + 1, angle);
        context.beginPath();
        context.rect(-3, -3, 6, 3.002);
        context.clip();
        context.setTransform(origin);
        pivot(index, angle);
        context.fillStyle = "#06080a";
        context.shadowColor = "#000";
        context.shadowBlur = 16;
        context.fill(blade);
        context.shadowBlur = 0;
        context.clip(blade);
        const dx = (index % 3) * 0.11;
        context.drawImage(texture, -0.55 + dx, -0.17, 1.98, 1.84);
        const gradient = context.createLinearGradient(0.08, 0, 0.22, 0.74);
        gradient.addColorStop(0, "#131e2777");
        gradient.addColorStop(0.19, "#02070dae");
        gradient.addColorStop(0.71, "#010306e6");
        gradient.addColorStop(1, "#000104");
        context.fillStyle = gradient;
        context.fillRect(-0.2, 0, 1.6, 1.6);
        context.fillStyle = "#000103";
        context.fillRect(-0.2, 0, 1.55, 0.014);
        context.restore();
    }

    return (progress: number, width: number, height: number) => {
        const smooth = (start: number, end: number) => {
            const x = Math.min(1, Math.max(0, (progress - start) / (end - start)));
            return x * x * (3 - 2 * x);
        };
        const cornerDistance = Math.hypot(width, height) / 2;
        context.setTransform(
            context.canvas.width / width,
            0,
            0,
            context.canvas.height / height,
            context.canvas.width / 2,
            context.canvas.height / 2
        );
        context.clearRect(-width, -height, width * 2, height * 2);
        const advance = smooth(0.015, 0.55),
            drive = smooth(0.49, 0.99);
        const diameter = Math.min(width, height);
        const radius =
            (diameter * (0.255 + 0.417 * advance)) /
            (1 - drive * (1 - (0.672 * diameter) / (cornerDistance * 1.5)));
        const travel = smooth(0.365, 0.93),
            angle = travel * 1.3;
        paint(1, () => {
            context.scale(radius, radius);
            context.beginPath();
            context.arc(0, 0, 1, 0, tau);
            context.clip();
            for (let index = 0; index < count; index++) drawBlade(index, angle);

            // Raking light falls across all plates from the same fixed source.
            context.globalCompositeOperation = "source-atop";
            const shade = context.createLinearGradient(-0.68, -0.83, 0.47, 0.73);
            shade.addColorStop(0, "#16243218");
            shade.addColorStop(0.57, "#010307b5");
            shade.addColorStop(1, "#000000e8");
            disk(1.01, shade);
            const edge = context.createRadialGradient(0, 0, 0.72, 0, 0, 1);
            edge.addColorStop(0, "#00000000");
            edge.addColorStop(1, "#000000cd");
            disk(1, edge);
        });
        return {
            radius,
            skyScale: 1.38 * (1 + 1.07 * smooth(0.01, 0.37) + 0.38 * drive),
            starScale: 1 + 0.58 * advance + drive,
            opacity: smooth(0, 0.185)
        };
    };
}
