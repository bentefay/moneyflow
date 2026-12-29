import type { Temporal } from "temporal-polyfill";

import type { DescriptionAliasWire, VaultState } from "./schema";

function getAlias(state: VaultState, aliasId: string): DescriptionAliasWire | undefined {
    const alias = state.descriptionAliases[aliasId];
    return typeof alias === "object" && alias != null ? alias : undefined;
}

function clearReferenceMap(
    referenceMap: Record<string, boolean> | undefined
): Record<string, boolean> {
    if (!referenceMap) return {};
    for (const id of Object.keys(referenceMap)) {
        if (id !== "$cid") delete referenceMap[id];
    }
    return referenceMap;
}

function normalizedRecoveryName(name: unknown, aliasId: string): string {
    return (typeof name === "string" ? name.trim().normalize("NFC") : "") || aliasId;
}

/**
 * Canonicalize the alias graph and rebuild both denormalized reference maps.
 *
 * Ordering by alias ID makes repair independent of insertion order. Chains flatten to their final
 * real node; a cycle elects its lexicographically smallest active member as the real node. Broken
 * targets become real aliases using retained recovery names. Transaction pointers are authoritative
 * for `transactionIds`; alias pointers are authoritative for `symlinkIds`.
 */
export function repairDescriptionAliases(state: VaultState): void {
    const aliases = Object.keys(state.descriptionAliases)
        .filter((aliasId) => getAlias(state, aliasId) != null)
        .sort();
    const activeIds = new Set(aliases.filter((aliasId) => !getAlias(state, aliasId)?.deletedAt));
    const tombstoneTimes = new Map<string, Temporal.Instant>();
    for (const startId of activeIds) {
        const path: string[] = [];
        const seen = new Set<string>();
        let currentId = startId;
        while (!seen.has(currentId)) {
            seen.add(currentId);
            path.push(currentId);
            const targetId = getAlias(state, currentId)?.targetAliasId;
            if (!targetId || targetId === currentId) break;
            const target = getAlias(state, targetId);
            if (!target) break;
            if (target.deletedAt) {
                for (const pathId of path) tombstoneTimes.set(pathId, target.deletedAt);
                break;
            }
            currentId = targetId;
        }
    }
    const repairableIds = new Set([...activeIds].filter((aliasId) => !tombstoneTimes.has(aliasId)));
    const roots = new Map<string, string>();

    for (const startId of repairableIds) {
        if (roots.has(startId)) continue;
        const path: string[] = [];
        const positions = new Map<string, number>();
        let currentId = startId;

        while (!roots.has(currentId) && !positions.has(currentId)) {
            positions.set(currentId, path.length);
            path.push(currentId);
            const alias = getAlias(state, currentId);
            const targetId = alias?.targetAliasId;
            if (!targetId || targetId === currentId || !repairableIds.has(targetId)) {
                roots.set(currentId, currentId);
                break;
            }
            currentId = targetId;
        }

        const cycleStart = positions.get(currentId);
        if (cycleStart != null && !roots.has(currentId)) {
            const cycleRoot = [...path.slice(cycleStart)].sort()[0];
            for (const cycleId of path.slice(cycleStart)) roots.set(cycleId, cycleRoot);
        }

        const resolvedRoot = roots.get(currentId) ?? roots.get(path[path.length - 1]);
        if (!resolvedRoot) throw new Error("Alias repair could not determine a canonical root");
        for (const pathId of path) roots.set(pathId, roots.get(pathId) ?? resolvedRoot);
    }

    const recoveryNames = new Map<string, string>();
    for (const rootId of [...new Set(roots.values())].sort()) {
        const memberIds = [
            rootId,
            ...[...repairableIds].filter(
                (aliasId) => aliasId !== rootId && roots.get(aliasId) === rootId
            )
        ];
        const recovered = memberIds
            .map((aliasId) => getAlias(state, aliasId)?.name)
            .find((name) => typeof name === "string" && name.trim() !== "");
        recoveryNames.set(rootId, normalizedRecoveryName(recovered, rootId));
    }

    for (const aliasId of aliases) {
        const alias = getAlias(state, aliasId);
        if (!alias) continue;
        alias.id = aliasId;
        Object.assign(alias, {
            symlinkIds: clearReferenceMap(alias.symlinkIds),
            transactionIds: clearReferenceMap(alias.transactionIds)
        });

        const propagatedDeletedAt = tombstoneTimes.get(aliasId);
        if (alias.deletedAt || propagatedDeletedAt) {
            alias.kind = "real";
            alias.name = normalizedRecoveryName(alias.name, aliasId);
            alias.targetAliasId = undefined;
            alias.deletedAt = alias.deletedAt ?? propagatedDeletedAt;
            continue;
        }

        const rootId = roots.get(aliasId);
        if (!rootId || rootId === aliasId) {
            alias.kind = "real";
            alias.name = recoveryNames.get(aliasId) ?? normalizedRecoveryName(alias.name, aliasId);
            alias.targetAliasId = undefined;
        } else {
            alias.kind = "symlink";
            alias.targetAliasId = rootId;
        }
    }

    for (const aliasId of repairableIds) {
        const alias = getAlias(state, aliasId);
        if (!alias || alias.kind !== "symlink" || !alias.targetAliasId) continue;
        const target = getAlias(state, alias.targetAliasId);
        if (target && !target.deletedAt && target.kind === "real") {
            target.symlinkIds[alias.id] = true;
        }
    }

    for (const tree of Object.values(state.transactions)) {
        if (typeof tree !== "object" || tree == null) continue;
        for (const year of tree.years) {
            for (const month of year.months) {
                for (const day of month.days) {
                    for (const transaction of day.transactions) {
                        const referencedAlias =
                            !transaction.deletedAt && transaction.descriptionAliasId
                                ? getAlias(state, transaction.descriptionAliasId)
                                : undefined;
                        if (referencedAlias && !referencedAlias.deletedAt) {
                            referencedAlias.transactionIds[transaction.id] = true;
                        } else {
                            transaction.descriptionAliasId = undefined;
                        }
                        for (const duplicate of transaction.suspectedDuplicates) {
                            const duplicateAlias =
                                !transaction.deletedAt &&
                                !duplicate.deletedAt &&
                                duplicate.descriptionAliasId
                                    ? getAlias(state, duplicate.descriptionAliasId)
                                    : undefined;
                            if (duplicateAlias && !duplicateAlias.deletedAt) {
                                duplicateAlias.transactionIds[duplicate.id] = true;
                            } else {
                                duplicate.descriptionAliasId = undefined;
                            }
                        }
                    }
                }
            }
        }
    }
}
