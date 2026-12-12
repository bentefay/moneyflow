import { type Locator } from "@playwright/test";

/** The rule output fields, as the inspector's `data-automation-field` attributes name them. */
export type AutomationField = "descriptionAlias" | "tags" | "allocation";

/**
 * The inspector card for the rule that sets `field` on the active row. A card lists every output
 * its rule has in a space-separated `data-automation-field`, so a grouped rule's card is found by
 * any of its fields.
 */
export function inspectorRuleCard(inspector: Locator, field: AutomationField): Locator {
    return inspector.locator(`[data-testid^="rule-inspector-"][data-automation-field~="${field}"]`);
}

/** Every rule card the inspector shows for the active row. */
export function inspectorRuleCards(inspector: Locator): Locator {
    return inspector.locator('[data-testid^="rule-inspector-"]');
}
