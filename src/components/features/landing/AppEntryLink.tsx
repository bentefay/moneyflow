import type { ComponentProps } from "react";

/** Entering the dynamic app requires a full document request to install its nonce-based CSP. */
export function AppEntryLink(props: ComponentProps<"a">) {
    return <a {...props} />;
}
