"use client";

/**
 * The Automations page: a list of grouped rules beside the shared {@link RuleEditor}.
 *
 * Save applies the chosen reach in a single vault action after previewing changes.
 */

import { ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { usePubkeyHash } from "@/hooks/use-identity";
import {
    useActiveFieldRules,
    useFieldRuleReachActions,
    useFieldRuleActions,
    usePersistAutomationPreference,
    useUserAutomationChoice,
    useVaultPreferences
} from "@/lib/crdt";
import { type BulkFieldRuleEntry } from "@/lib/crdt/field-rules";
import { type RememberedRuleChoice } from "@/lib/domain/automation/preferences";
import {
    type FieldRule,
    type RuleField,
    type RuleReachKind,
    ruleOutputFields
} from "@/lib/domain/automation/rules";
import { cn } from "@/lib/utils";

import { Catalog, CatalogExample } from "../Catalog";
import {
    draftFromRule,
    mutationErrorMessage,
    mutationErrorToFieldErrors,
    RULE_FIELD_LABELS,
    ruleConditionsLabel
} from "./rule-editor-data";
import {
    addDraftOutput,
    draftRuleContentEquals,
    emptyRuleDraft,
    rememberedChoiceFromDraft,
    type RuleEditorDraft,
    type RuleEditorFieldErrors,
    unsavedOutputField,
    draftReach,
    validateRuleDraft
} from "./rule-editor-model";
import { RuleEditor, type RuleEditorSplitPreview, type RuleEditorTitle } from "./RuleEditor";
import { useRuleEditorOptions } from "./use-rule-editor-options";
import { type RulePopulationCandidate, useRulePopulationCount } from "./use-rule-population-count";

type EditorTarget =
    | { readonly mode: "create" }
    | { readonly mode: "edit"; readonly ruleId: string };

const NEW_RULE_TITLE: RuleEditorTitle = { kind: "new" };

function countOutcomes(entries: readonly BulkFieldRuleEntry[]): {
    readonly applied: number;
    readonly rejected: number;
} {
    let applied = 0;
    let rejected = 0;
    for (const entry of entries) {
        for (const outcome of entry.outcomes) {
            if (outcome.status === "applied") applied += 1;
            else if (outcome.status === "rejected" || outcome.status === "alias-error") {
                rejected += 1;
            }
        }
    }
    return { applied, rejected };
}

function outputFieldsLabel(rule: FieldRule): string {
    return ruleOutputFields(rule)
        .map((field) => RULE_FIELD_LABELS[field])
        .join(" · ");
}

export interface FieldRulesManagerProps {
    readonly className?: string;
}

const REACH_GROUPS: readonly RuleReachKind[] = ["all", "from", "transactions"];
export function FieldRulesManager({ className }: FieldRulesManagerProps): React.JSX.Element {
    const rules = useActiveFieldRules();
    const options = useRuleEditorOptions();
    const preferences = useVaultPreferences();
    const pubkeyHash = usePubkeyHash();
    const remembered = useUserAutomationChoice(pubkeyHash);

    const { remove, split } = useFieldRuleActions();
    const { setReach, createAndApply, reapply } = useFieldRuleReachActions();
    const persistPreference = usePersistAutomationPreference();

    const currencyCode = preferences?.defaultCurrency ?? "USD";

    const editorRef = useRef<HTMLDivElement>(null);
    // On phones the editor follows the entire list, potentially several screens away.
    const focusEditor = () => {
        requestAnimationFrame(() =>
            editorRef.current?.querySelector<HTMLElement>("input, button")?.focus()
        );
    };
    const [target, setTarget] = useState<EditorTarget | null>(null);
    const [draft, setDraft] = useState<RuleEditorDraft | null>(null);
    const [errors, setErrors] = useState<RuleEditorFieldErrors>({});
    const [status, setStatus] = useState<string | null>(null);
    // The output whose split preview is open. Split writes nothing until the preview is confirmed.
    const [splitField, setSplitField] = useState<RuleField | null>(null);

    const selectedRule =
        target?.mode === "edit" ? (rules.find((rule) => rule.id === target.ruleId) ?? null) : null;

    const openRule = (rule: FieldRule, choice: RememberedRuleChoice): void => {
        setTarget({ mode: "edit", ruleId: rule.id });
        setDraft(draftFromRule(rule, currencyCode, choice));
        setErrors({});
        setSplitField(null);
    };

    const openCreate = (): void => {
        setTarget({ mode: "create" });
        focusEditor();
        setDraft(emptyRuleDraft(remembered));
        setErrors({});
        setStatus(null);
        setSplitField(null);
    };

    const closeEditor = (): void => {
        setTarget(null);
        setDraft(null);
        setErrors({});
        setSplitField(null);
    };

    const storedDraft =
        selectedRule == null ? null : draftFromRule(selectedRule, currencyCode, remembered);
    const unchanged =
        draft != null &&
        storedDraft != null &&
        !draft.replaceExceptions &&
        draftRuleContentEquals(draft, storedDraft);
    const reachOnly =
        draft != null &&
        storedDraft != null &&
        draftRuleContentEquals(
            { ...draft, reach: storedDraft.reach, reachDate: storedDraft.reachDate },
            storedDraft
        );
    const getCandidate = (): RulePopulationCandidate | null => {
        if (draft == null || target == null) return null;
        const validation = validateRuleDraft(draft, currencyCode);
        const reach = draftReach(draft);
        if (!validation.ok || !reach) return null;
        return {
            id: target.mode === "edit" ? target.ruleId : "automations-page-draft",
            descriptionText: draft.descriptionText.trim(),
            write: validation.value,
            reach,
            reachOnly,
            reapply: unchanged,
            replaceExceptions: draft.replaceExceptions
        };
    };
    const populationCandidate = getCandidate();
    const population = useRulePopulationCount({ candidate: populationCandidate });

    const handleApply = (): void => {
        if (draft == null || target == null) return;
        const validation = validateRuleDraft(draft, currencyCode);
        if (!validation.ok) {
            setErrors(validation.errors);
            return;
        }
        const reach = draftReach(draft);
        if (!reach) return;
        if (target.mode === "create" && reach.kind === "transactions") return;
        const result =
            target.mode === "create" && reach.kind !== "transactions"
                ? createAndApply({
                      id: crypto.randomUUID(),
                      descriptionText: draft.descriptionText.trim(),
                      ...validation.value,
                      createdAtEpochMs: Temporal.Now.instant().epochMilliseconds,
                      reach,
                      replaceExceptions: draft.replaceExceptions
                  })
                : target.mode === "edit"
                  ? setReach({
                        id: target.ruleId,
                        reach,
                        update: reachOnly ? undefined : validation.value,
                        replaceExceptions: draft.replaceExceptions
                    })
                  : null;
        if (!result) return;
        if (!result.ok) {
            setErrors(mutationErrorToFieldErrors(result.error));
            return;
        }
        const { rejected } = countOutcomes(result.value.entries);
        setStatus(
            `Saved. ${result.value.appliedCount} transactions updated, ${rejected} rejected.`
        );
        const choice = rememberedChoiceFromDraft(draft, remembered);
        if (pubkeyHash != null) persistPreference({ pubkeyHash, choice });
        openRule(result.value.rule, choice);
    };

    const handleReapply = () => {
        if (target?.mode !== "edit" || !unchanged) return;
        const result = reapply({ id: target.ruleId });
        if (!result.ok) {
            setErrors(mutationErrorToFieldErrors(result.error));
            return;
        }
        const { rejected } = countOutcomes(result.value.entries);
        setStatus(
            `Reapplied. ${result.value.appliedCount} transactions updated, ${rejected} rejected.`
        );
    };

    const handleDelete = (ruleId: string): void => {
        const result = remove({ id: ruleId, deletedAtEpochMs: Date.now() });
        if (!result.ok) {
            setStatus(mutationErrorMessage(result.error));
            return;
        }
        setStatus(null);
        closeEditor();
    };

    const confirmSplit = (ruleId: string, field: RuleField): void => {
        setSplitField(null);
        const result = split({
            id: ruleId,
            field,
            newRuleId: crypto.randomUUID(),
            createdAtEpochMs: Date.now()
        });
        if (!result.ok) {
            setStatus(mutationErrorMessage(result.error));
            return;
        }
        setStatus(`Split ${RULE_FIELD_LABELS[field].toLowerCase()} into its own rule.`);
        openRule(result.value.split, remembered);
    };

    const handleAddOutput = (field: RuleField): void => {
        if (draft == null) return;
        setDraft(addDraftOutput(draft, field, remembered.tagMode));
    };

    // Split rewrites the stored rule, so it is offered only while the draft still IS the stored rule:
    // pressing it over unsaved edits would discard them, and an output added but not saved has
    // nothing stored to split. That added output is marked pending instead.

    const pendingField =
        draft == null || storedDraft == null
            ? undefined
            : unsavedOutputField(draft, storedDraft.outputs);
    const splittable =
        selectedRule != null &&
        storedDraft != null &&
        draft != null &&
        ruleOutputFields(selectedRule).length > 1 &&
        draftRuleContentEquals(draft, storedDraft);

    const splitPreview: RuleEditorSplitPreview | undefined =
        splitField == null || target?.mode !== "edit" || !splittable
            ? undefined
            : {
                  field: splitField,
                  onConfirm: () => confirmSplit(target.ruleId, splitField),
                  onCancel: () => setSplitField(null)
              };

    const handleDraftChange = (next: RuleEditorDraft): void => {
        setDraft(next);
        setErrors({});
    };

    const editorTitle: RuleEditorTitle =
        selectedRule == null
            ? NEW_RULE_TITLE
            : {
                  kind: "rule",
                  conditions: ruleConditionsLabel(selectedRule, options.accounts, currencyCode)
              };

    return (
        <Catalog
            wide
            className={cn("@container space-y-3", className)}
            title="Automations"
            description="Apply rules to exact bank descriptions. More specific matches by account or amount take priority."
            action="New rule"
            actionTestId="new-rule-btn"
            onCreate={target?.mode === "create" ? undefined : openCreate}
        >
            {(rules.length > 0 || status != null) && (
                <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
                    {rules.length > 0 && (
                        <p className="text-foreground font-medium tabular-nums">
                            {rules.length} active rule{rules.length === 1 ? "" : "s"}
                        </p>
                    )}
                    {status != null && (
                        <p data-testid="apply-summary" role="status">
                            {status}
                        </p>
                    )}
                </div>
            )}

            <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-[min(42%,calc(100%-26rem))_minmax(0,1fr)]">
                {rules.length === 0 ? (
                    <div>
                        <CatalogExample kind="rules" />
                    </div>
                ) : (
                    <div
                        aria-label="Automation rules"
                        className="bg-card min-w-0 divide-y self-start overflow-hidden rounded-xl border"
                        data-testid="rule-list"
                    >
                        {REACH_GROUPS.map((kind) => {
                            const group = rules.filter((rule) => rule.reach.kind === kind);
                            const label =
                                kind === "all"
                                    ? "Applied to everything"
                                    : kind === "from"
                                      ? "Applied from a date"
                                      : "Applied to specific transactions";
                            const items = (
                                <ul className="divide-y">
                                    {group.map((rule) => {
                                        const selected = selectedRule?.id === rule.id;
                                        return (
                                            <li key={rule.id}>
                                                <button
                                                    aria-current={selected ? "true" : undefined}
                                                    className={cn(
                                                        "hover:bg-accent focus-visible:ring-ring/50 grid w-full cursor-pointer gap-1 p-3 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-inset sm:px-4",
                                                        selected &&
                                                            "bg-violet-500/10 shadow-[inset_3px_0_var(--color-violet-500)] hover:bg-violet-500/15"
                                                    )}
                                                    data-testid={`rule-item-${rule.id}`}
                                                    onClick={() => {
                                                        setStatus(null);
                                                        if (!selected) openRule(rule, remembered);
                                                        focusEditor();
                                                    }}
                                                    type="button"
                                                >
                                                    <span className="text-sm font-medium wrap-anywhere">
                                                        {ruleConditionsLabel(
                                                            rule,
                                                            options.accounts,
                                                            currencyCode
                                                        )}
                                                    </span>
                                                    <span className="text-muted-foreground text-xs">
                                                        {outputFieldsLabel(rule)}
                                                        {rule.reach.kind === "from"
                                                            ? " · " + rule.reach.date.toString()
                                                            : ""}
                                                    </span>
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            );
                            return kind === "transactions" ? (
                                <details key={kind} className="group">
                                    <summary className="bg-muted/50 hover:bg-muted focus-visible:ring-ring/50 flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 p-3 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-inset sm:px-4 [&::-webkit-details-marker]:hidden">
                                        {label} ({group.length})
                                        <ChevronDown
                                            aria-hidden="true"
                                            className="text-muted-foreground size-4 shrink-0 group-open:rotate-180"
                                        />
                                    </summary>
                                    {items}
                                </details>
                            ) : (
                                <section key={kind}>
                                    <h3 className="bg-muted/50 p-3 text-sm font-medium sm:px-4">
                                        {label} ({group.length})
                                    </h3>
                                    {items}
                                </section>
                            );
                        })}
                    </div>
                )}

                <div
                    ref={editorRef}
                    className="bg-card min-w-0 rounded-xl border p-3 sm:p-4 [&_button:not([role=radio],[role=checkbox])]:min-h-[44px]"
                >
                    {draft != null && target != null ? (
                        <RuleEditor
                            accounts={options.accounts}
                            aliases={options.aliases}
                            applyLabel="Save"
                            canSplit={splittable}
                            context="standalone"
                            currencyCode={currencyCode}
                            draft={draft}
                            errors={errors}
                            idPrefix="automations-rule"
                            key={target.mode === "edit" ? target.ruleId : "new"}
                            mode={target.mode}
                            onAddOutput={handleAddOutput}
                            onApply={handleApply}
                            onReapply={unchanged ? handleReapply : undefined}
                            onCancel={closeEditor}
                            onDelete={
                                target.mode === "edit"
                                    ? () => handleDelete(target.ruleId)
                                    : undefined
                            }
                            onDraftChange={handleDraftChange}
                            onSplit={target.mode === "edit" ? setSplitField : undefined}
                            pendingField={pendingField}
                            people={options.people}
                            populationCount={population?.count}
                            exceptions={population?.exceptions}
                            narrower={population?.narrower}
                            splitPreview={splitPreview}
                            tags={options.tags}
                            title={editorTitle}
                        />
                    ) : (
                        <div className="flex h-full max-h-72 min-h-20 flex-col items-center justify-center gap-1 text-center @2xl:min-h-40">
                            <h2 className="font-semibold">Rule details</h2>
                            <p className="text-muted-foreground text-sm">
                                {rules.length === 0
                                    ? "Choose New rule to create your first automation."
                                    : "Select a rule to see its details."}
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </Catalog>
    );
}
