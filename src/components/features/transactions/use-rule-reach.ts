"use client";
import { useLayoutEffect, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { usePubkeyHash } from "@/hooks/use-identity";
import { useFieldRuleReachActions, useUserAutomationChoice } from "@/lib/crdt";
import type { FieldRuleEdit } from "@/lib/domain/automation/output-edit";
import { fieldAppliesToManual } from "@/lib/domain/automation/rules";

import { mutationErrorMessage } from "../automations/rule-editor-data";
import type { TransactionGridWorkspaceController } from "./hooks/useTransactionGridController";
import { combinedEdit } from "./pending-rule-reach";

export function useRuleReach(controller: TransactionGridWorkspaceController) {
    const [error, setError] = useState<string | null>(null);
    const { createFromEdit, applyPending, readRow } = useFieldRuleReachActions();
    const remembered = useUserAutomationChoice(usePubkeyHash());
    useLayoutEffect(
        () =>
            controller.registerRuleReachHandlers({
                automatic: remembered.applyOnLeaveRow ?? false,
                commit(owner, context, previous) {
                    const row = readRow(owner.transactionId);
                    if (
                        !row ||
                        row.subject.descriptionText == null ||
                        (row.subject.isManual && !fieldAppliesToManual(owner.field))
                    )
                        return null;
                    const before = context?.field === "tags" ? context.originalTagIds : [];
                    const change: FieldRuleEdit =
                        owner.field === "tags"
                            ? {
                                  field: "tags",
                                  edit: {
                                      value: { mode: "add", tagIds: row.tagIds },
                                      added: row.tagIds.filter((id) => !before.includes(id)),
                                      removed: before.filter((id) => !row.tagIds.includes(id))
                                  }
                              }
                            : owner.field === "allocation"
                              ? {
                                    field: "allocation",
                                    edit: {
                                        value: { allocations: row.allocations },
                                        added: [],
                                        removed: []
                                    }
                                }
                              : {
                                    field: "descriptionAlias",
                                    edit: {
                                        value: { aliasId: row.aliasId ?? "" },
                                        added: [],
                                        removed: []
                                    }
                                };
                    const result = createFromEdit({
                        id: crypto.randomUUID(),
                        transactionId: owner.transactionId,
                        descriptionText: row.subject.descriptionText,
                        createdAtEpochMs: Temporal.Now.instant().epochMilliseconds,
                        ...change
                    });
                    setError(result.ok ? null : mutationErrorMessage(result.error));
                    if (!result.ok || !result.value.rule) return null;
                    return {
                        owner,
                        subject: row.subject,
                        ruleId: result.value.rule.id,
                        keepSeparate: previous?.keepSeparate ?? result.value.keepSeparate ?? false,
                        edit: combinedEdit(previous?.edit, change),
                        choice: previous?.choice ?? remembered.reach ?? "from",
                        replaceExceptions: false
                    };
                },
                apply(entry, retainedRuleIds) {
                    const result = applyPending({
                        ruleId: entry.ruleId,
                        keepSeparate: entry.keepSeparate,
                        transactionId: entry.owner.transactionId,
                        choice: entry.choice,
                        edit: entry.edit,
                        replaceExceptions: entry.replaceExceptions,
                        retainedRuleIds,
                        deletedAtEpochMs: Temporal.Now.instant().epochMilliseconds
                    });
                    return result.ok ? null : mutationErrorMessage(result.error);
                }
            }),
        [controller, createFromEdit, applyPending, readRow, remembered]
    );
    return error;
}
