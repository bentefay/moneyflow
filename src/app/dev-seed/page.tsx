import { notFound } from "next/navigation";

import { isLocalDevelopment } from "@/lib/development/local";

export default async function SeedPage() {
    if (process.env.NODE_ENV !== "development" || !isLocalDevelopment()) notFound();
    const { ScenarioSetup } = await import("./ScenarioSetup");
    return <ScenarioSetup />;
}
