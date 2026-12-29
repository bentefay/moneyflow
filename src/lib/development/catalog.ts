export const scenarios = [
    { id: "fresh", name: "Fresh start", people: ["Alex"] },
    { id: "personal", name: "Personal finances", people: ["Alex"] },
    { id: "household", name: "Shared household", people: ["Alex", "Sam"] },
    { id: "complex", name: "Complex household", people: ["Alex", "Sam", "Jo"] },
    { id: "automation", name: "Automation playground", people: ["Alex"] },
    { id: "raw", name: "Raw imports", people: ["Alex"] },
    { id: "large", name: "Large dataset", people: ["Alex"] }
] as const;

export type Scenario = (typeof scenarios)[number];

// Only the seed runner calls these functions, each in a fresh browser context. The phrase
// travels directly to the local CLI via Playwright, never through the application server.
declare global {
    interface Window {
        moneyTagSeed?: {
            register(): Promise<{ phrase: string; hash: string }>;
            create(id: string, hashes: string[]): Promise<string>;
            openInvite(link: string): void;
        };
    }
}
