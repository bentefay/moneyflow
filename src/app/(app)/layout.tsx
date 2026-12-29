import { connection } from "next/server";

import AppShell from "./app-shell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
    // A nonce can only be attached to framework scripts at request time.
    await connection();
    return <AppShell>{children}</AppShell>;
}
