import { Loader2 } from "lucide-react";

export function VaultLoading() {
    return (
        <div role="status" className="flex min-h-dvh flex-col items-center justify-center gap-3">
            <Loader2 aria-hidden="true" className="size-8 motion-safe:animate-spin" />
            <span className="text-muted-foreground text-sm">Opening your vault…</span>
        </div>
    );
}
