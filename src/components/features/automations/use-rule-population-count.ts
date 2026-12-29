"use client";
import { useMemo } from "react";

import { useActiveFieldRules, useRulePopulation } from "@/lib/crdt";
import type { RuleReachChange } from "@/lib/crdt/field-rule-mutations";
import {
    countRulePopulation,
    type RulePopulationTransaction
} from "@/lib/domain/automation/population";
import {
    buildFieldRule,
    ruleGoverns,
    rulePredicatesEqual,
    ruleOutputFields,
    ruleReachesEqual,
    ruleScopeRank,
    type FieldRule,
    type RuleReach
} from "@/lib/domain/automation/rules";

import type { ResolvedRuleWrite } from "./rule-editor-model";

export interface RulePopulationCandidate {
    readonly id: string;
    readonly descriptionText: string;
    readonly write: ResolvedRuleWrite;
    readonly reach: RuleReachChange;
    readonly replaceExceptions: boolean;
    readonly retained?: ReadonlySet<string>;
    readonly reachOnly?: boolean;
    readonly reapply?: boolean;
}

export function previewReach(
    rule: FieldRule,
    rules: readonly FieldRule[],
    rows: readonly RulePopulationTransaction[],
    replace: boolean | "reapply",
    removedTagIds: readonly string[] = [],
    exclude?: string,
    reachOnly?: FieldRule
) {
    const fields = ruleOutputFields(rule);
    const covered = rows.filter((row) => ruleGoverns(rule, row.subject));
    const other = rules.filter(
        (candidate) =>
            candidate.id !== rule.id &&
            candidate.id !== exclude &&
            fields.some((field) => candidate.outputs[field] != null) &&
            candidate.descriptionText === rule.descriptionText
    );
    const exceptions = other.filter(
        (candidate) =>
            candidate.reach.kind === "transactions" &&
            rulePredicatesEqual(rule, candidate) &&
            covered.some((row) => ruleGoverns(candidate, row.subject))
    );
    const narrower = other.filter(
        (candidate) =>
            !rulePredicatesEqual(rule, candidate) &&
            ruleScopeRank(candidate) > ruleScopeRank(rule) &&
            covered.some((row) => ruleGoverns(candidate, row.subject))
    );
    const excluded = new Set(
        other
            .filter(
                (candidate) =>
                    ruleReachesEqual(candidate.reach, rule.reach) &&
                    rulePredicatesEqual(candidate, rule) &&
                    rule.reach.kind !== "transactions"
            )
            .map((candidate) => String(candidate.id))
    );
    if (exclude) excluded.add(exclude);
    if (replace === true) for (const exception of exceptions) excluded.add(exception.id);
    const transactions =
        reachOnly == null
            ? covered
            : covered.filter(
                  (row) =>
                      !ruleGoverns(reachOnly, row.subject) ||
                      (replace === true &&
                          exceptions.some((exception) => ruleGoverns(exception, row.subject)))
              );
    return {
        count: countRulePopulation({
            rule,
            rules,
            transactions,
            excludedRuleIds: replace === "reapply" ? undefined : excluded,
            removedTagIds,
            scope: "all",
            referenceDate: null
        }),
        exceptions: rule.reach.kind === "transactions" ? 0 : exceptions.length,
        narrower: narrower.length
    };
}

export function useRulePopulationCount({
    candidate
}: {
    readonly candidate: RulePopulationCandidate | null;
}) {
    const rules = useActiveFieldRules(
        candidate?.retained,
        candidate?.reapply ? candidate.id : undefined
    );
    const rows = useRulePopulation();
    return useMemo(() => {
        if (!candidate) return undefined;
        const previous = rules.find((rule) => rule.id === candidate.id);
        if (candidate.reapply) {
            // Reapplying a saved rule never displaces a competing rule, even in a shared slot.
            return previous == null
                ? { count: 0, exceptions: 0, narrower: 0 }
                : previewReach(previous, rules, rows, "reapply");
        }
        if (candidate.reach.kind === "transactions" && previous?.reach.kind !== "transactions")
            return { count: 0, exceptions: 0, narrower: 0 };
        const reach: RuleReach =
            candidate.reach.kind === "transactions"
                ? (previous?.reach ?? { kind: "all" })
                : candidate.reach;
        const built = buildFieldRule({
            id: candidate.id,
            descriptionText: candidate.descriptionText,
            ...candidate.write,
            reach,
            createdAtEpochMs: previous?.createdAt.epochMilliseconds ?? 0
        });
        if (!built.ok) return undefined;
        const tags = built.value.outputs.tags;
        const removed = tags
            ? previous?.outputs.tags?.tagIds.filter((id) => !tags.tagIds.includes(id))
            : [];
        return previewReach(
            built.value,
            rules,
            rows,
            candidate.replaceExceptions,
            removed,
            undefined,
            candidate.reachOnly ? previous : undefined
        );
    }, [candidate, rows, rules]);
}
