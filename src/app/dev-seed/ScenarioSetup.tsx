"use client";

import { useEffect } from "react";

import { ensureMemberPerson } from "@/lib/crdt/person";
import { createIdentity, storeIdentitySession } from "@/lib/crypto/identity";
import type {} from "@/lib/development/catalog";
import { developmentIdentitiesEnabled } from "@/lib/development/enabled";
import { populateScenario } from "@/lib/development/scenarios";
import { trpc } from "@/lib/trpc";
import { ensureDefaultVault, setActiveVaultStorage } from "@/lib/vault/ensure-default";

export function ScenarioSetup() {
    const { client } = trpc.useUtils();
    useEffect(() => {
        if (!developmentIdentitiesEnabled(window.location.origin)) return;
        window.moneyTagSeed = {
            async register() {
                const identity = await createIdentity();
                storeIdentitySession(identity);
                await client.user.register.mutate({});
                return { phrase: identity.mnemonic, hash: identity.pubkeyHash };
            },
            async create(id, hashes) {
                const vault = await ensureDefaultVault({
                    api: {
                        listVaults: () => client.vault.list.query(),
                        createVault: (input) => client.vault.create.mutate(input),
                        saveSnapshot: (input) => client.sync.saveSnapshot.mutate(input)
                    },
                    initialize(state) {
                        for (const hash of hashes.slice(1)) ensureMemberPerson(state, hash);
                        populateScenario(state, id, hashes);
                    }
                });
                if (!vault.created) throw new Error("Expected a new seed vault");
                setActiveVaultStorage({ id: vault.vaultId });
                return vault.vaultId;
            }
        };
        return () => {
            delete window.moneyTagSeed;
        };
    }, [client]);
    return <p>Local scenario setup for the MoneyTag CLI.</p>;
}
