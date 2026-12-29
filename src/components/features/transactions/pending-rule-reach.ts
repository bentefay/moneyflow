import type { FieldRuleEdit } from "@/lib/domain/automation/output-edit";
import type { FieldRuleId, RuleMatchSubject, RuleReachKind } from "@/lib/domain/automation/rules";

import type { TransactionGridAutomationEditorContext } from "./cells/editor-lifecycle";
import type { TransactionAutomationOwner } from "./hooks/useTransactionGridController";

export interface PendingRuleReach {
    readonly keepSeparate?: boolean;
    readonly ruleId: FieldRuleId;
    readonly owner: TransactionAutomationOwner;
    readonly subject: RuleMatchSubject;
    readonly edit: FieldRuleEdit;
    readonly choice: RuleReachKind;
    readonly replaceExceptions: boolean;
    readonly error?: string;
}
export type PendingRuleReachChange = Partial<
    Pick<PendingRuleReach, "choice" | "replaceExceptions" | "error">
>;
export interface RuleReachHandlers {
    readonly commit: (
        owner: TransactionAutomationOwner,
        context: TransactionGridAutomationEditorContext | undefined,
        previous: PendingRuleReach | undefined
    ) => PendingRuleReach | null;
    readonly apply: (
        entry: PendingRuleReach,
        retainedRuleIds: ReadonlySet<string>
    ) => string | null;
    readonly automatic: boolean;
}

/** Several edits before Apply represent a single net change from the original row. */
export function combinedEdit(
    previous: FieldRuleEdit | undefined,
    next: FieldRuleEdit
): FieldRuleEdit {
    if (previous?.field !== "tags" || next.field !== "tags") return next;
    const added = new Set(previous.edit.added);
    const removed = new Set(previous.edit.removed);
    for (const id of next.edit.removed) if (!added.delete(id)) removed.add(id);
    for (const id of next.edit.added) if (!removed.delete(id)) added.add(id);
    return {
        field: "tags",
        edit: { value: next.edit.value, added: [...added], removed: [...removed] }
    };
}

export function clearsField(change: FieldRuleEdit): boolean {
    switch (change.field) {
        case "tags":
            return change.edit.value.tagIds.length === 0;
        case "descriptionAlias":
            return change.edit.value.aliasId === "";
        case "allocation":
            return Object.keys(change.edit.value.allocations).length === 0;
    }
}
