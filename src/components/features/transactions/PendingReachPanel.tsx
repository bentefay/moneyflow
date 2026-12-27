"use client";
import { useId, useMemo } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { usePubkeyHash } from "@/hooks/use-identity";
import {
    useRulePopulation,
    usePersistAutomationPreference,
    useUserAutomationChoice
} from "@/lib/crdt";
import { transformRuleOutput } from "@/lib/domain/automation/output-edit";
import { pendingReachAction } from "@/lib/domain/automation/pending-reach";
import { type FieldRule, type RuleReachKind } from "@/lib/domain/automation/rules";
import { cn } from "@/lib/utils";

import {
    RULE_FIELD_LABELS,
    draftOutputsFromRule,
    outputValueSummary
} from "../automations/rule-editor-data";
import { RuleReachControl } from "../automations/RuleReachControl";
import { useRuleEditorOptions } from "../automations/use-rule-editor-options";
import { previewReach } from "../automations/use-rule-population-count";
import type { TransactionGridWorkspaceController } from "./hooks/useTransactionGridController";
import type { PendingRuleReach } from "./pending-rule-reach";

export interface PendingReachPanelProps {
    /** The one-row rule already saved by the cell commit. */
    readonly rule: FieldRule;
    readonly rules: readonly FieldRule[];
    readonly entry: PendingRuleReach;
    readonly controller: TransactionGridWorkspaceController;
    readonly focusHeading: () => void;
    readonly className?: string;
}

export function PendingReachPanel({
    rule,
    rules,
    entry,
    controller,
    focusHeading,
    className
}: PendingReachPanelProps) {
    const id = useId();
    const user = usePubkeyHash();
    const remembered = useUserAutomationChoice(user);
    const persist = usePersistAutomationPreference();
    const rows = useRulePopulation();
    const options = useRuleEditorOptions();
    const { subject, choice, edit } = entry;
    const { host, fromPreview, allPreview } = useMemo(() => {
        const action = pendingReachAction(rules, edit.field, subject, "all");
        const host = action.kind === "update" ? action.host : null;
        const from: FieldRule = { ...rule, reach: { kind: "from", date: subject.date } };
        const all: FieldRule = host
            ? {
                  ...host,
                  outputs:
                      edit.field === "tags"
                          ? { tags: transformRuleOutput("tags", host.outputs.tags, edit.edit) }
                          : rule.outputs
              }
            : { ...rule, reach: { kind: "all" } };
        const removed = edit.field === "tags" ? edit.edit.removed : [];
        const fromPreview = previewReach(
            from,
            rules,
            rows,
            choice === "from" && entry.replaceExceptions,
            removed,
            rule.id
        );
        const allPreview = previewReach(
            all,
            rules,
            rows,
            choice === "all" && entry.replaceExceptions,
            removed,
            rule.id
        );
        return { host, fromPreview, allPreview };
    }, [choice, edit, entry.replaceExceptions, rows, rule, rules, subject]);
    const preview = choice === "transactions" ? null : choice === "from" ? fromPreview : allPreview;
    const automatic = remembered.applyOnLeaveRow ?? false;
    const change = (reach: RuleReachKind, auto: boolean) => {
        controller.changePendingReach(rule.id, {
            choice: reach,
            replaceExceptions: reach === entry.choice && entry.replaceExceptions,
            error: undefined
        });
        if (user != null)
            persist({ pubkeyHash: user, choice: { ...remembered, reach, applyOnLeaveRow: auto } });
    };
    const count = (n: number) => n + " transaction" + (n === 1 ? "" : "s") + " would change";
    const date = subject.date.toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric"
    });
    const target =
        host?.reach.kind === "from"
            ? "the rule from " + host.reach.date.toString()
            : "the all-matching rule";
    return (
        <div
            className={cn("space-y-3 rounded-md border p-3", className)}
            data-testid={"pending-reach-" + edit.field}
        >
            <h4 className="text-sm font-medium">
                {RULE_FIELD_LABELS[edit.field]} ·{" "}
                {outputValueSummary(edit.field, draftOutputsFromRule(rule), options)}
            </h4>
            <RuleReachControl
                value={choice}
                onChange={(next) => change(next, automatic)}
                date={subject.date.toString()}
                specificLabel="Only this transaction"
                fromHint={
                    date +
                    " · " +
                    count(fromPreview.count) +
                    (host ? " · Previous rule keeps earlier rows" : "")
                }
                allHint={(host ? "Edit " + target + " · " : "") + count(allPreview.count)}
            />
            {preview?.exceptions ? (
                <Label className="flex items-start gap-2">
                    <Checkbox
                        checked={entry.replaceExceptions}
                        onCheckedChange={(checked) =>
                            controller.changePendingReach(rule.id, {
                                replaceExceptions: checked === true
                            })
                        }
                    />
                    Also replace {preview.exceptions} exception{preview.exceptions === 1 ? "" : "s"}{" "}
                    on these rows
                </Label>
            ) : null}
            {preview?.narrower ? (
                <p className="text-muted-foreground text-xs">
                    {preview.narrower} more specific rules keep their rows.
                </p>
            ) : null}
            <Label htmlFor={id} className="flex items-start gap-2">
                <Checkbox
                    data-testid="rule-automatic"
                    id={id}
                    checked={automatic}
                    onCheckedChange={(checked) => change(choice, checked === true)}
                />
                Apply automatically when I leave the row
            </Label>
            {entry.error ? <p role="alert">{entry.error}</p> : null}
            <Button
                type="button"
                size="sm"
                onClick={() => {
                    if (controller.applyPendingReach(rule.id)) focusHeading();
                }}
            >
                Apply now
            </Button>
        </div>
    );
}
