import { fireEvent, render, screen } from "@testing-library/react";
import { Temporal } from "temporal-polyfill";
import { describe, it, expect, vi } from "vitest";

import { FieldRulesManager } from "@/components/features/automations/FieldRulesManager";
import { RuleReachControl } from "@/components/features/automations/RuleReachControl";
import { previewReach } from "@/components/features/automations/use-rule-population-count";
import { combinedEdit, clearsField } from "@/components/features/transactions/pending-rule-reach";
import { asTransactionId } from "@/components/features/transactions/table-model/ids";
import { tagSetChanged } from "@/components/features/transactions/tag-set-changed";
import { DEFAULT_REMEMBERED_CHOICE } from "@/lib/domain/automation/preferences";
import { FieldRuleIdSchema, type FieldRule, type RuleReach } from "@/lib/domain/automation/rules";
import { asMinorUnits } from "@/lib/domain/currency";

function rule(descriptionText: string, reach: RuleReach): FieldRule {
    return {
        descriptionText,
        reach,
        id: FieldRuleIdSchema.parse(descriptionText),
        outputs: { tags: { mode: "add", tagIds: ["work"] } },
        createdAt: Temporal.Instant.fromEpochMilliseconds(1)
    };
}
vi.mock("@/hooks/use-identity", () => ({ usePubkeyHash: () => "user" }));
vi.mock("@/components/features/automations/use-rule-editor-options", () => ({
    useRuleEditorOptions: () => ({ accounts: [], tags: [], people: [], aliases: [] })
}));
vi.mock("@/lib/crdt", () => ({
    useActiveFieldRules: () => [
        rule("Anytime", { kind: "all" }),
        rule("Summer", { kind: "from", date: Temporal.PlainDate.from("2026-07-25") }),
        rule("Exception", { kind: "transactions", ids: new Set([asTransactionId("b")]) })
    ],
    useVaultPreferences: () => null,
    useUserAutomationChoice: () => DEFAULT_REMEMBERED_CHOICE,
    useFieldRuleActions: () => ({}),
    useFieldRuleReachActions: () => ({}),
    useRulePopulation: () => [],
    usePersistAutomationPreference: () => vi.fn()
}));
describe("Rule reach", () => {
    it("previews occupied dates, removal-only changes, and exception replacement", () => {
        const date = Temporal.PlainDate.from("2026-07-25");
        const rows = ["a", "b"].map((id) => ({
            subject: {
                descriptionText: "Shop",
                transactionId: asTransactionId(id),
                accountId: "bank",
                amount: asMinorUnits(-450),
                date,
                isManual: false
            },
            tagIds: ["work", "old"],
            date,
            allocations: {},
            aliasId: null
        }));
        const candidate = rule("Shop", { kind: "from", date });
        const existing = { ...candidate, id: FieldRuleIdSchema.parse("occupied") };
        const exception = {
            ...rule("exception", { kind: "transactions", ids: new Set([asTransactionId("a")]) }),
            descriptionText: "Shop"
        };
        const rules = [existing, exception];
        expect(previewReach(candidate, rules, rows, false)).toMatchObject({
            count: 0,
            exceptions: 1
        });
        expect(previewReach(candidate, rules, rows, false, ["old"]).count).toBe(1);
        expect(previewReach(candidate, rules, rows, true, ["old"]).count).toBe(2);
    });
    it("keeps concurrent winners and exceptions in force when reapplying an unchanged rule", () => {
        const saved = rule("Shop", { kind: "all" });
        const newer = {
            ...saved,
            id: FieldRuleIdSchema.parse("newer"),
            createdAt: Temporal.Instant.fromEpochMilliseconds(2)
        };
        const exception = {
            ...rule("exception", { kind: "transactions", ids: new Set([asTransactionId("a")]) }),
            descriptionText: "Shop"
        };
        const date = Temporal.PlainDate.from("2026-07-25");
        const rows = ["a", "b"].map((id) => ({
            subject: {
                descriptionText: "Shop",
                transactionId: asTransactionId(id),
                accountId: "bank",
                amount: asMinorUnits(-450),
                date,
                isManual: false
            },
            tagIds: [],
            date,
            allocations: {},
            aliasId: null
        }));
        expect(previewReach(saved, [saved, exception], rows, "reapply")).toMatchObject({
            count: 1,
            exceptions: 1
        });
        expect(previewReach(saved, [saved, exception, newer], rows, "reapply")).toMatchObject({
            count: 0,
            exceptions: 1
        });
    });

    it("groups by reach and collapses specific transactions with a count", () => {
        render(<FieldRulesManager />);
        expect(screen.getByTestId("rule-item-Anytime")).toBeVisible();
        expect(screen.getByTestId("rule-item-Summer")).toBeVisible();
        expect(screen.getByText(/2026-07-25/)).toBeVisible();
        expect(screen.getByTestId("rule-item-Exception")).not.toBeVisible();
        fireEvent.click(screen.getByText("Applied to specific transactions (1)"));
        expect(screen.getByTestId("rule-item-Exception")).toBeVisible();
    });
    it("only offers specific reach for an existing rule and sends date edits", () => {
        const change = vi.fn(),
            date = vi.fn();
        const view = render(<RuleReachControl value="all" onChange={change} date="" />);
        expect(screen.getAllByRole("radio")).toHaveLength(2);
        fireEvent.click(screen.getByRole("radio", { name: "From this date" }));
        expect(change).toHaveBeenCalledWith("from");
        view.rerender(
            <RuleReachControl
                value="from"
                specificLabel="Only this transaction"
                date="2026-07-25"
                onChange={change}
                onDateChange={date}
            />
        );
        expect(screen.getAllByRole("radio")).toHaveLength(3);
        fireEvent.change(screen.getByLabelText("Reach start date"), {
            target: { value: "2026-08-10" }
        });
        expect(date).toHaveBeenCalledWith("2026-08-10");
    });
    it("cancels repeated additions and removals before applying", () => {
        expect(tagSetChanged(["a", "b", "b"], ["b", "a"])).toBe(false);
        const result = combinedEdit(
            {
                field: "tags",
                edit: {
                    value: { mode: "add", tagIds: ["home"] },
                    added: ["home"],
                    removed: ["work"]
                }
            },
            {
                field: "tags",
                edit: { value: { mode: "add", tagIds: [] }, added: [], removed: ["home"] }
            }
        );
        expect(result.edit).toMatchObject({ added: [], removed: ["work"] });
        expect(clearsField(result)).toBe(true);
    });
});
