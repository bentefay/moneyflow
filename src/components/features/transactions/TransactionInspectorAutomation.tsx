"use client";

/** Winning rules and pending reach choices share the inspector's focus ownership. */
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { Button } from "@/components/ui/button";
import { usePubkeyHash } from "@/hooks/use-identity";
import {
    useActiveFieldRules,
    useRulePopulation,
    useFieldRuleReachActions,
    useUserAutomationChoice
} from "@/lib/crdt";
import { resolveRuleFoldOffer } from "@/lib/domain/automation/extension";
import { pendingReachAction } from "@/lib/domain/automation/pending-reach";
import { buildRuleIndex } from "@/lib/domain/automation/rule-index";
import {
    fieldAppliesToManual,
    ruleMatchesSubject,
    rulePredicatesEqual,
    ruleReachesEqual,
    RULE_FIELDS,
    selectWinningRule
} from "@/lib/domain/automation/rules";
import {
    primaryOutputField,
    type FieldRule,
    type RuleField,
    type RuleMatchSubject,
    ruleOutputFields
} from "@/lib/domain/automation/rules";

import {
    RULE_FIELD_LABELS,
    currentValueLabel,
    draftFromRule,
    draftOutputsFromRule,
    formatAmountForRuleLabel,
    outputValueSummary,
    ruleConditionsLabel
} from "../automations/rule-editor-data";
import { draftRuleContentEquals, unsavedOutputField } from "../automations/rule-editor-model";
import {
    RuleEditor,
    type RuleEditorDivergence,
    type RuleEditorSplitPreview,
    type RuleEditorTitle,
    type RuleEditorTransaction
} from "../automations/RuleEditor";
import { previewReach } from "../automations/use-rule-population-count";
import {
    computeRuleCardStates,
    type RobotCurrentValue,
    type RuleCardState
} from "./field-rule-robot-state";
import {
    useTransactionGridControllerSnapshot,
    type TransactionGridWorkspaceController
} from "./hooks/useTransactionGridController";
import { PendingReachPanel } from "./PendingReachPanel";
import type {
    TransactionId,
    TransactionInspectorBindingRegistration,
    TransactionInspectorControlBinding
} from "./table-model";
import { useTransactionRuleWorkflow } from "./use-transaction-rule-workflow";

export interface TransactionInspectorAutomationContext {
    readonly subject: RuleMatchSubject;
    readonly referenceDate: Temporal.PlainDate;
    readonly accountLabel: string;
    readonly currents: readonly RobotCurrentValue[];
}

export interface TransactionInspectorAutomationProps {
    readonly controller: TransactionGridWorkspaceController;
    readonly transactionId: TransactionId;
    readonly context: TransactionInspectorAutomationContext;
}

const HEADING_BINDING: TransactionInspectorControlBinding = {
    action: "automation",
    kind: "action"
};

type RegisterElement = (element: HTMLDivElement | null) => void | (() => void);

/** Register an element, and its portaled popups, as one inspector control under `binding`. */
function useInspectorRegistration(
    controller: TransactionGridWorkspaceController,
    transactionId: TransactionId,
    binding: TransactionInspectorControlBinding
): { readonly registerControl: RegisterElement; readonly registerPortal: RegisterElement } {
    const registration = useMemo<TransactionInspectorBindingRegistration>(
        () => ({ binding, transactionOwner: transactionId }),
        [binding, transactionId]
    );
    const registerControl = useCallback(
        (element: HTMLDivElement | null) => {
            if (element == null) return;
            return controller.registerInspectorControl(registration, element);
        },
        [controller, registration]
    );
    const registerPortal = useCallback(
        (element: HTMLDivElement | null) => {
            if (element == null) return;
            return controller.registerInspectorPortal(registration, element);
        },
        [controller, registration]
    );
    return { registerControl, registerPortal };
}

function transactionConditions(
    context: TransactionInspectorAutomationContext,
    currencyCode: string
): RuleEditorTransaction {
    return {
        accountId: context.subject.accountId,
        accountLabel: context.accountLabel,
        amount: context.subject.amount,
        amountLabel: formatAmountForRuleLabel(context.subject.amount, currencyCode)
    };
}

/**
 * A note when a rule's stored conditions differ from the row. A winning rule matches the row, so this
 * only fires if a rule is shown for a row it does not match; it keeps the card honest if that changes.
 */
function storedConditionsNote(
    rule: FieldRule,
    context: TransactionInspectorAutomationContext,
    currencyCode: string
): string | undefined {
    const differences = [
        ...(rule.accountId != null && rule.accountId !== context.subject.accountId
            ? [`this transaction is on ${context.accountLabel}`]
            : []),
        ...(rule.amount != null && rule.amount !== context.subject.amount
            ? [
                  `this transaction is ${formatAmountForRuleLabel(context.subject.amount, currencyCode)}`
              ]
            : [])
    ];
    return differences.length === 0
        ? undefined
        : `Stored conditions shown; ${differences.join(", ")}.`;
}

// ============================================================================
// Rule cards
// ============================================================================

function InspectorRuleCard(props: {
    readonly controller: TransactionGridWorkspaceController;
    readonly transactionId: TransactionId;
    readonly context: TransactionInspectorAutomationContext;
    readonly state: RuleCardState;
    readonly rules: readonly FieldRule[];
    readonly retained: ReadonlySet<string>;
    readonly focusHeading: () => void;
}): React.JSX.Element {
    const { controller, transactionId, context, state, focusHeading } = props;
    const { rule } = state;
    const idPrefix = useId();
    const binding = useMemo<TransactionInspectorControlBinding>(
        () => ({ kind: "automation-rule", ruleId: rule.id }),
        [rule.id]
    );
    const { registerControl, registerPortal } = useInspectorRegistration(
        controller,
        transactionId,
        binding
    );
    const workflow = useTransactionRuleWorkflow({
        transactionId,
        rule,
        retained: props.retained,
        accountId: context.subject.accountId,
        referenceDate: context.referenceDate
    });
    const { options, currencyCode, remembered } = workflow;
    const [splitField, setSplitField] = useState<RuleField | null>(null);

    // Split rewrites the stored rule, so it is offered only while the draft still IS that rule; an
    // output added but not saved is pending instead. Same gate as the Automations page.
    const storedDraft = useMemo(
        () => draftFromRule(rule, currencyCode, remembered),
        [currencyCode, remembered, rule]
    );
    const splittable =
        ruleOutputFields(rule).length > 1 && draftRuleContentEquals(workflow.draft, storedDraft);
    const { fold } = useFieldRuleReachActions();
    const rows = useRulePopulation();
    const [foldError, setFoldError] = useState<string | null>(null);
    const primary = primaryOutputField(rule.outputs);
    const settled = props.rules.filter((other) => !props.retained.has(other.id));
    const offer = resolveRuleFoldOffer({
        oneRowRule: rule,
        field: primary,
        subject: context.subject,
        rules: settled.filter((other) => !ruleReachesEqual(other.reach, rule.reach))
    });
    // Split leaves one single-action rule. Offer each compatible pair once, on that card.
    const sameScopeTargets =
        ruleOutputFields(rule).length === 1
            ? settled.filter(
                  (other) =>
                      rulePredicatesEqual(other, rule) &&
                      ruleReachesEqual(other.reach, rule.reach) &&
                      other.outputs[primary] == null &&
                      (ruleOutputFields(other).length > 1 ||
                          RULE_FIELDS.indexOf(primaryOutputField(other.outputs)) <
                              RULE_FIELDS.indexOf(primary))
              )
            : [];
    const widerTargets =
        offer.kind === "fold-update"
            ? [offer.owner]
            : offer.kind === "fold-extend"
              ? [offer.host]
              : offer.kind === "ambiguous"
                ? offer.candidates
                : [];
    const targets = draftRuleContentEquals(workflow.draft, storedDraft)
        ? [...sameScopeTargets, ...widerTargets]
        : [];
    const pendingField = unsavedOutputField(workflow.draft, storedDraft.outputs);

    const divergence = useMemo(() => {
        const stored = draftOutputsFromRule(rule);
        const entries: Partial<Record<RuleField, RuleEditorDivergence>> = {};
        for (const current of context.currents) {
            if (!state.driftFields.includes(current.field)) continue;
            entries[current.field] = {
                ruleValue: outputValueSummary(current.field, stored, options),
                rowValue: currentValueLabel(current, options)
            };
        }
        return entries;
    }, [context.currents, options, rule, state.driftFields]);
    const title = useMemo<RuleEditorTitle>(
        () => ({
            kind: "rule",
            conditions: ruleConditionsLabel(rule, options.accounts, currencyCode)
        }),
        [currencyCode, options.accounts, rule]
    );
    const transaction = useMemo(
        () => transactionConditions(context, currencyCode),
        [context, currencyCode]
    );

    const save = useCallback(() => {
        if (!workflow.save()) return;
        focusHeading();
    }, [focusHeading, workflow]);
    const cancel = useCallback(() => {
        focusHeading();
        setSplitField(null);
        workflow.resetDraft();
    }, [focusHeading, workflow]);
    const remove = useCallback(() => {
        focusHeading();
        workflow.remove();
    }, [focusHeading, workflow]);
    // Apply-this is whole-row: one click applies every winning rule, resolving drift on every card.
    const applyThis = useCallback(() => {
        focusHeading();
        workflow.applyThis();
    }, [focusHeading, workflow]);
    const splitPreview = useMemo<RuleEditorSplitPreview | undefined>(
        () =>
            splitField == null || !splittable
                ? undefined
                : {
                      field: splitField,
                      onConfirm: () => {
                          focusHeading();
                          setSplitField(null);
                          workflow.split(splitField);
                      },
                      // Back unmounts the focused button, so focus moves to the heading first.
                      onCancel: () => {
                          focusHeading();
                          setSplitField(null);
                      }
                  },
        [focusHeading, splitField, splittable, workflow]
    );

    return (
        <div
            ref={registerControl}
            className="border-border bg-muted/15 rounded-xl border p-3"
            data-automation-field={ruleOutputFields(rule).join(" ")}
            data-testid={`rule-inspector-${rule.id}`}
        >
            <RuleEditor
                accounts={options.accounts}
                aliases={options.aliases}
                canSplit={splittable}
                context="transaction"
                currencyCode={currencyCode}
                divergence={divergence}
                draft={workflow.draft}
                errors={workflow.errors}
                idPrefix={idPrefix}
                mode="edit"
                onAddOutput={workflow.addOutput}
                onApply={save}
                onReapply={
                    workflow.reapply
                        ? () => {
                              if (workflow.reapply?.()) focusHeading();
                          }
                        : undefined
                }
                onApplyThis={applyThis}
                onCancel={cancel}
                onDelete={remove}
                onDraftChange={workflow.setDraft}
                onSplit={setSplitField}
                pendingField={pendingField}
                people={options.people}
                populationCount={workflow.populationCount}
                exceptions={workflow.exceptions}
                narrower={workflow.narrower}
                referenceDate={context.referenceDate}
                registerPortal={registerPortal}
                splitPreview={splitPreview}
                storedConditionsNote={storedConditionsNote(rule, context, currencyCode)}
                tags={options.tags}
                title={title}
                transaction={transaction}
            />
            {targets.map((target) => {
                const sameReach = ruleReachesEqual(rule.reach, target.reach);
                const foldCount = sameReach
                    ? 0
                    : previewReach(
                          { ...target, outputs: rule.outputs },
                          props.rules,
                          rows,
                          false,
                          [],
                          rule.id
                      ).count;
                return (
                    <div key={target.id} className="mt-3 space-y-2 border-t pt-3">
                        <p className="text-sm">
                            Combine with the{" "}
                            {ruleOutputFields(target)
                                .map((field) => RULE_FIELD_LABELS[field])
                                .join(" and ")}{" "}
                            rule{" "}
                            {target.reach.kind === "from"
                                ? "from " + target.reach.date.toString()
                                : target.reach.kind === "all"
                                  ? "for all dates"
                                  : "for these transactions"}
                            . {foldCount} transaction{foldCount === 1 ? "" : "s"} would change. This
                            removes the separate rule.
                        </p>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="rule-fold"
                            onClick={() => {
                                if (sameReach) {
                                    if (workflow.combine(primary, target.id)) focusHeading();
                                    return;
                                }
                                const result = fold({
                                    oneRowRuleId: rule.id,
                                    hostId: target.id,
                                    retainedRuleIds: props.retained,
                                    deletedAtEpochMs: Temporal.Now.instant().epochMilliseconds
                                });
                                if (result.ok) focusHeading();
                                else setFoldError("Could not combine these rules.");
                            }}
                        >
                            Combine rules
                        </Button>
                    </div>
                );
            })}
            {foldError ? <p role="alert">{foldError}</p> : null}
        </div>
    );
}

export function TransactionInspectorAutomation({
    context,
    controller,
    transactionId
}: TransactionInspectorAutomationProps): React.JSX.Element {
    const heading = useRef<HTMLHeadingElement | null>(null);
    const headingRegistration = useMemo<TransactionInspectorBindingRegistration>(
        () => ({ binding: HEADING_BINDING, transactionOwner: transactionId }),
        [transactionId]
    );
    const registerHeading = useCallback(
        (element: HTMLHeadingElement | null) => {
            heading.current = element;
            if (element == null) return;
            const unregister = controller.registerInspectorControl(headingRegistration, element);
            return () => {
                heading.current = null;
                unregister();
            };
        },
        [controller, headingRegistration]
    );
    const focusHeading = useCallback(() => {
        heading.current?.focus({ preventScroll: true });
    }, []);

    const snapshot = useTransactionGridControllerSnapshot(controller);
    const pending = snapshot.automation.pending;
    const retained = useMemo(() => new Set(pending.keys()), [pending]);
    const rules = useActiveFieldRules(retained);
    const index = useMemo(() => buildRuleIndex(rules), [rules]);
    const cards = computeRuleCardStates(index, context.subject, context.currents);
    const remembered = useUserAutomationChoice(usePubkeyHash());
    const { extendToTransaction, setReach } = useFieldRuleReachActions();
    const offers = useMemo(
        () =>
            rules.filter(
                (rule) =>
                    rule.reach.kind !== "all" &&
                    ruleMatchesSubject(rule, context.subject) &&
                    ruleOutputFields(rule).some(
                        (field) =>
                            (!context.subject.isManual || fieldAppliesToManual(field)) &&
                            selectWinningRule(index, field, context.subject) == null
                    )
            ),
        [rules, index, context.subject]
    );
    const editor = snapshot.automation.editor;
    const preview = editor?.owner.transactionId === transactionId ? editor.context : null;
    const livePreview = () => {
        if (
            !preview ||
            !context.subject.descriptionText ||
            (context.subject.isManual && !fieldAppliesToManual(preview.field))
        )
            return null;
        const previous = [...pending.values()].find(
            (entry) =>
                entry.owner.transactionId === transactionId && entry.owner.field === preview.field
        );
        const choice = previous?.choice ?? remembered.reach ?? "from";
        const action = pendingReachAction(rules, preview.field, context.subject, choice);
        const winner = selectWinningRule(index, preview.field, context.subject);
        const cleared =
            preview.field === "tags"
                ? preview.draftTagIds.length === 0
                : preview.field === "descriptionAlias"
                  ? preview.draftText.trim() === ""
                  : preview.draft.text.trim() === "" &&
                    Object.keys(preview.originalAllocations).every(
                        (id) => id === preview.draft.personId
                    );
        if (cleared && !winner) return "Enter clears the field. No rule will be created.";
        const next =
            action.kind === "keep"
                ? "Only this transaction changes."
                : (remembered.applyOnLeaveRow && !cleared ? "Leaving this row" : "Apply now") +
                  (action.kind === "update"
                      ? " updates the existing rule."
                      : action.reach.kind === "from"
                        ? " applies the change from " + action.reach.date.toString() + " onward."
                        : " applies the change to all matching transactions.");
        return "Enter saves a rule for this transaction. " + next;
    };
    const message = livePreview();
    const [offerError, setOfferError] = useState<string | null>(null);
    return (
        <div className="space-y-3">
            <h3
                ref={registerHeading}
                className="text-sm font-semibold outline-none"
                data-testid="transaction-inspector-automation-title"
                id="transaction-inspector-automation-title"
                tabIndex={-1}
            >
                Automation
            </h3>
            {message ? (
                <p
                    className="text-muted-foreground border-l-2 border-violet-500/60 pl-3 text-xs leading-5 wrap-anywhere"
                    data-testid="rule-live-preview"
                >
                    {message}
                </p>
            ) : null}
            {cards.map((state) => {
                const entry = pending.get(state.rule.id);
                if (entry && entry.owner.transactionId === transactionId)
                    return (
                        <RegisteredPending
                            key={state.rule.id}
                            controller={controller}
                            state={state}
                            transactionId={transactionId}
                        >
                            <PendingReachPanel
                                rule={state.rule}
                                rules={rules}
                                entry={entry}
                                controller={controller}
                                focusHeading={focusHeading}
                            />
                        </RegisteredPending>
                    );
                return (
                    <InspectorRuleCard
                        key={state.rule.id}
                        rules={rules}
                        retained={retained}
                        context={context}
                        controller={controller}
                        focusHeading={focusHeading}
                        state={state}
                        transactionId={transactionId}
                    />
                );
            })}
            {offers.length > 0 ? (
                <div className="space-y-2 rounded-md border p-3">
                    <p className="text-sm">A rule for this text exists.</p>
                    {offers.map((rule) => (
                        <div key={rule.id}>
                            {rule.reach.kind === "from" ? (
                                <WidenPreview rule={rule} rules={rules} />
                            ) : null}
                            <Button
                                key={rule.id}
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                    const result =
                                        rule.reach.kind === "transactions"
                                            ? extendToTransaction({
                                                  id: rule.id,
                                                  transactionId,
                                                  retainedRuleIds: retained
                                              })
                                            : setReach({
                                                  id: rule.id,
                                                  reach: { kind: "all" },
                                                  retainedRuleIds: retained
                                              });
                                    if (result.ok) {
                                        focusHeading();
                                        setOfferError(null);
                                    } else setOfferError("This rule could not be extended.");
                                }}
                            >
                                {ruleOutputFields(rule)
                                    .map((field) => RULE_FIELD_LABELS[field])
                                    .join(", ")}{" "}
                                ·{" "}
                                {rule.reach.kind === "transactions"
                                    ? "Extend to this transaction"
                                    : "Widen to all matching"}
                            </Button>
                        </div>
                    ))}
                    {offerError ? <p role="alert">{offerError}</p> : null}
                </div>
            ) : null}
            {cards.length === 0 && !message && offers.length === 0 ? (
                <p
                    className="text-muted-foreground text-sm"
                    data-testid="transaction-automation-empty"
                >
                    No rule applies to this transaction. Edit a field to create one.
                </p>
            ) : null}
        </div>
    );
}

function RegisteredPending({
    controller,
    state,
    transactionId,
    children
}: {
    readonly controller: TransactionGridWorkspaceController;
    readonly state: RuleCardState;
    readonly transactionId: TransactionId;
    readonly children: React.ReactNode;
}) {
    const binding = useMemo<TransactionInspectorControlBinding>(
        () => ({ kind: "automation-rule", ruleId: state.rule.id }),
        [state.rule.id]
    );
    const { registerControl } = useInspectorRegistration(controller, transactionId, binding);
    return <div ref={registerControl}>{children}</div>;
}

/** Only subscribe to the full population when an older row can widen a dated rule. */
function WidenPreview({
    rule,
    rules
}: {
    readonly rule: FieldRule;
    readonly rules: readonly FieldRule[];
}) {
    const population = useRulePopulation();
    const count = useMemo(
        () =>
            previewReach(
                { ...rule, reach: { kind: "all" } },
                rules,
                population,
                false,
                [],
                undefined,
                rule
            ).count,
        [rule, rules, population]
    );
    return (
        <p className="text-xs">
            {count} transaction{count === 1 ? "" : "s"} would change
        </p>
    );
}
