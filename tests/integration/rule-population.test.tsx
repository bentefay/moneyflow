import { act, render } from "@testing-library/react";
import { expect, it } from "vitest";

import { useRulePopulation, VaultProvider } from "@/lib/crdt/context";
import { createDescriptionAlias } from "@/lib/crdt/description-aliases";
import { findTransaction } from "@/lib/crdt/queries";
import type { VaultState } from "@/lib/crdt/schema";

import { buildRuleEngineFixture } from "./helpers/rule-engine-fixture";

it("reuses the inspector population across remounts until a transaction or alias changes", () => {
    const { vault, sampleLocation } = buildRuleEngineFixture(1, 0);
    let population: ReturnType<typeof useRulePopulation> = [];
    function Inspector() {
        population = useRulePopulation();
        return null;
    }
    const view = render(
        <VaultProvider doc={vault.doc}>
            <Inspector key="first" />
        </VaultProvider>
    );
    const initial = population;
    expect(initial).toHaveLength(1);
    act(() => {
        vault.mirror.setState((state: VaultState) => {
            state.preferences.name = "Renamed";
        });
    });
    view.rerender(
        <VaultProvider doc={vault.doc}>
            <Inspector key="second" />
        </VaultProvider>
    );
    expect(population).toBe(initial);
    act(() => {
        vault.mirror.setState((state: VaultState) => {
            findTransaction(state.transactions, sampleLocation)?.tagIds.push("new-tag");
        });
    });
    expect(population).not.toBe(initial);
    const tagged = population;
    act(() => {
        vault.mirror.setState((state: VaultState) => {
            createDescriptionAlias(state, { aliasId: "new-alias", name: "New" });
        });
    });
    expect(population).not.toBe(tagged);
    view.unmount();
    vault.mirror.dispose();
});
