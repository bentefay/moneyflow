# Rule reach — implementation plan

R1 shipped on main. R2a, R2b and R3 are implemented on `feat/rule-reach-r2`. The
[specification](spec.md), [worked examples](mockup.html) and [handover](r2-handover.md) supersede
the original plan below. The offline retention decision in section 3.6 of the specification
supersedes the handover’s physical collection step.

## Decisions taken for this implementation

1. **Narrowest at commit.** Finishing an edit always creates a one-row rule (or updates the row's
   existing one-row rule). Nothing else is written on Enter. See spec 3.1.
2. **The chosen reach decides the target.** Only keeps the exception. From starts a version on the
   row’s date. All updates the winning wide rule or creates an all-dates rule. Each user remembers
   reach and automatic application separately. Entering the inspector stays on the row. Cleared
   fields never spread automatically.
3. **Reach rank.** Explicit sets win, then the latest applicable date, then all dates. Conditions,
   recency and id break ties in that order.
4. **Uniqueness.** For each field and condition set, allow one all-dates rule, one rule per start
   date and disjoint explicit sets. Create and widen fold into an occupied position.
5. **Wire.** `reach` on the rule, additive, decoding to `all` when absent so existing rules govern
   what they govern today. No data migration.
6. **Removed.** The pending proposal atom and the blur finalizer in the grid controller, the "apply
   on blur" checkbox and the per-gesture scope radios. The remembered preference record keeps its
   restriction fields and gains `lastReach` and `applyOnLeaveRow`; `lastApplyMode` stays on the wire
   and seeds the two new values once.
7. **Replacing exceptions and orphan handling.** Widening or updating offers a per-apply "Also
   replace N exceptions on these rows" option, off by default, that soft-deletes the covered one-row
   rules in the same vault action. More specific rules are never touched. Empty-set rules and
   redundant exceptions are treated as non-rules on read (`readActiveFieldRules` filters them) and
   retained in storage so offline changes can revive them.
8. **The ownership contract document is not edited**; the reach spec supersedes it and says so.
9. **Reference semantics.** `mockup.html` is a faithful simulation of the spec, including the
   pending default, the leave-row trigger, and the uniqueness groups; when the spec is silent, the
   mockup decides.

## Phase R1 — original domain, engine and CRDT plan

This historical outline records the starting point before the changes in R2a.

**Domain (`src/lib/domain/automation/`)**

- `rules.ts`: `RuleReach` type and `FieldRule.reach`; `ruleReaches(rule, transactionId, date)`;
  `ruleGoverns(rule, subject, transactionId, date)` = `ruleMatchesSubject` and reaches;
  `ruleScopeRank` gains the reach dimension as the most significant component (one new rank level
  for explicit-set reach); `selectWinningRule` takes the transaction id and date through the subject
  (`RuleMatchSubject` gains `transactionId` and `date`); uniqueness keys gain the reach kind, and
  `findUniquenessCollision` additionally refuses an explicit-set rule whose set intersects another
  explicit-set rule's set on the same field and slot. Decode defaults reach to `all`; encode writes
  it.
- `extension.ts`: the ladder is retargeted to the fold offer. Given a one-row rule on a row and the
  other rules with identical conditions, return `fold-extend { host }` when a host lacks the field,
  `fold-update { owner }` when a host owns the field, `ambiguous`, or `none`. Same ordering rules as
  today; same no-tiebreak guarantee.
- `population.ts`: counts rows a rule would govern under a candidate reach, used for the "N
  transactions change" line when widening; unchanged signature plus a `reach` override.
- `apply.ts`: `planRuleApplications` filters by governs, so import and bulk apply only touch
  governed rows.

**CRDT (`src/lib/crdt/`)**

- `schema.ts`: `reach` and `reachTransactionIds` on `fieldRuleSchema`.
- `field-rule-mutations.ts`:
    - `createFieldRuleFromEdit(state, { transactionId, date, descriptionText, accountId?, amount?, field, output })`
      → one-row rule, or updates the existing one-row rule on that slot for that row.
    - `setFieldRuleReach(state, { id, reach })` → validates the collision rule, writes the reach,
      applies outputs to newly governed rows in the same draft, returns the applied count. Narrowing
      to explicit-set captures the currently governed ids and applies nothing.
    - `extendFieldRuleReachToTransaction(state, { id, transactionId })` → adds one id, applies to
      that row.
    - `foldFieldRuleIntoHost(state, { oneRowRuleId, hostId })` → host output updated (or added) and
      applied across host reach, one-row rule soft-deleted; one draft.
    - `splitFieldRuleOutput` and `moveFieldRuleOutput` carry reach; move refuses `reach-mismatch`.
    - `removeTransactionFromRuleReach(state, transactionIds)` called from `deleteTransaction`,
      `deleteTransactionsByImport` and the duplicate merge path in `mutations.ts`; an emptied set
      leaves the rule in place.
- `field-rules.ts`: `applyFieldRulesToImport` applies only governing rules per row; bulk apply by
  reach; `readActiveFieldRules` unchanged.
- `context.tsx`: hooks for the new mutations; `useApplyFieldRules` keeps `applyAll`/`applyNewerThan`
  only as the implementation behind `setFieldRuleReach`.

**Tests (R1)**: unit tables for reach rank, governs, uniqueness with overlapping sets, decode
default; fast-check property that the index-backed winner still equals the list winner with reach;
the fold ladder over the spec's worked examples E1–E12; integration tests for every new mutation
(happy path, each refusal with zero mutation), id maintenance on delete/import-delete/merge, import
governing by reach; existing tests updated deliberately where the old "every active rule applies on
import" expectation changes.

## Phase R2a — domain and CRDT

Implemented date precedence, occupied-position folding, per-field narrowing, copy-with-edit, tag
removal, exception replacement and preference migration. The integration suite exercises E1–E16 and
offline merge ordering. Performance tests cover automatic application on row exit.

## Phase R2b — inspector and Automations

Implemented pending entries keyed by rule id, live previews, counts, remembered choices, reach
controls, fold and split, and the grouped Automations list. The old proposal flow is retired.
Browser journeys cover E1–E16, keyboard ownership and manual transaction eligibility.

## Phase R3 — documentation and PR

Updated the [behaviour guide](../fusion-mission-recovery/behaviour.md) and the
[domain model](../fusion-mission-recovery/domain-model.html). One PR covers all three phases.

## Verification

Run `MONEYFLOW_E2E_PORT=3108 run check` and review each phase independently.
