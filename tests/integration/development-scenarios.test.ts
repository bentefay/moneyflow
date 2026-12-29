import { describe, expect, it } from "vitest";

import { getDefaultVaultState, DEFAULT_PERSON_ID, DEFAULT_STATUS_IDS } from "@/lib/crdt/defaults";
import { readActiveFieldRules } from "@/lib/crdt/field-rules";
import { createVaultMirror, createVaultMirrorFromSnapshot } from "@/lib/crdt/mirror";
import { ensureMemberPerson } from "@/lib/crdt/person";
import { getAllTransactions } from "@/lib/crdt/queries";
import { type VaultState } from "@/lib/crdt/schema";
import { getEntriesOfLoroMap } from "@/lib/crdt/utils";
import { scenarios, type Scenario } from "@/lib/development/catalog";
import { populateScenario } from "@/lib/development/scenarios";
import { calculateSettlementBalances } from "@/lib/domain/settlement";

function seed(scenario: Scenario) {
    const initialState = getDefaultVaultState();
    const hashes = scenario.people.map((name) => "test-" + name);
    ensureMemberPerson(initialState, hashes[0], { adoptDefaultPerson: true });
    const vault = createVaultMirror();
    vault.mirror.setState(() => initialState);
    vault.mirror.setState((state: VaultState) => {
        for (const hash of hashes.slice(1)) ensureMemberPerson(state, hash);
        populateScenario(state, scenario.id, hashes);
    });
    const snapshot = vault.doc.export({ mode: "snapshot" });
    vault.mirror.dispose();
    return createVaultMirrorFromSnapshot(snapshot);
}

describe("development scenarios", () => {
    for (const scenario of scenarios) {
        if (scenario.id === "large") continue;
        it("round trips " + scenario.name + " through a real vault snapshot", () => {
            const { mirror } = seed(scenario);
            try {
                const state = mirror.getState();
                const rows = getAllTransactions(state.transactions);
                const rules = readActiveFieldRules(state);
                const settlement = calculateSettlementBalances(
                    state.transactions,
                    state.accounts,
                    state.statuses,
                    state.preferences.defaultCurrency
                );
                expect(settlement.issues).toEqual([]);
                const people = getEntriesOfLoroMap(state.people).map(([, person]) => person.name);
                if (scenario.id === "fresh") {
                    expect(rows).toHaveLength(0);
                    expect(people).toEqual(["Me"]);
                    return;
                }
                expect(state.preferences.name).toBe(scenario.name);
                expect(people.sort()).toEqual([...scenario.people].sort());
                if (scenario.id === "raw") {
                    expect(rows).toHaveLength(1000);
                    expect(new Set(rows.map((row) => row.description)).size).toBe(23);
                    expect(
                        new Set(rows.map((row) => row.date.toString() + "/" + row.description)).size
                    ).toBe(1000);
                    expect(
                        rows.every(
                            (row) =>
                                row.statusId === DEFAULT_STATUS_IDS.FOR_REVIEW &&
                                row.tagIds.length === 0 &&
                                !row.descriptionAliasId
                        )
                    ).toBe(true);
                    expect(rules).toHaveLength(0);
                    expect(getEntriesOfLoroMap(state.imports)).toHaveLength(1);
                    return;
                }
                expect(rows.some((row) => row.tagIds.length && row.descriptionAliasId)).toBe(true);
                switch (scenario.id) {
                    case "personal":
                        expect(new Set(rows.map((row) => row.date.month)).size).toBe(6);
                        expect(new Set(rows.map((row) => row.accountId)).size).toBe(2);
                        break;
                    case "household":
                        expect(settlement.obligations).toMatchObject([
                            {
                                creditorPersonId: DEFAULT_PERSON_ID,
                                currency: "AUD",
                                amountMinor: 3900
                            }
                        ]);
                        break;
                    case "complex":
                        expect(
                            new Set(settlement.obligations.map((item) => item.currency))
                        ).toEqual(new Set(["EUR", "AUD"]));
                        expect(rows.some((row) => row.amount === 2000)).toBe(true);
                        break;
                    case "automation":
                        expect(new Set(rules.map((rule) => rule.reach.kind))).toEqual(
                            new Set(["all", "from", "transactions"])
                        );
                        expect(new Set(rows.map((row) => row.tagIds[0])).size).toBe(3);
                        break;
                }
            } finally {
                mirror.dispose();
            }
        });
    }
});
