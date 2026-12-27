/** Canonical tag-set representation: duplicate references collapse and order is irrelevant. */
export function canonicalTagIds(tagIds: readonly string[]): readonly string[] {
    return [...new Set(tagIds)].sort();
}

/**
 * Whether a tag edit actually changed the canonical set.
 *
 * Recommitting duplicate or reordered tag references must leave the rule untouched.
 */
export function tagSetChanged(next: readonly string[], previous: readonly string[]): boolean {
    const canonicalNext = canonicalTagIds(next);
    const canonicalPrevious = canonicalTagIds(previous);
    return (
        canonicalNext.length !== canonicalPrevious.length ||
        canonicalNext.some((id, index) => id !== canonicalPrevious[index])
    );
}
