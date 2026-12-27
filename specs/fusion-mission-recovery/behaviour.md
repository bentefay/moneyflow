# Refine transaction editing and simplify automation rules — desired behaviour

This is a reconstruction of the behaviour the mission asked for, written for a reader of the product
rather than an implementer. It is assembled from the saved Fusion plan (`specification.md`), the
earlier automation requirement in `specs/human-scratch.md` lines 247–295, the matching audit and the
ownership contract. The original interview transcript is lost, so each section carries a provenance
mark:

- **[confirmed]** — your own words survive, in `specs/human-scratch.md`, or the mission statement
  states it directly.
- **[saved plan]** — in Fusion's saved feature descriptions and acceptance criteria. Almost
  certainly derived from the interview, but paraphrased by the agent.
- **[proposed]** — an agent's resolution of a question the plan left open. Not approved by you.
- **[rule reach]** — current behaviour from
  [the rule reach specification](../017-rule-reach/spec.md) and its
  [worked examples](../017-rule-reach/mockup.html).

Where the saved plan changes something your scratch file said, the change is called out.

---

## 1. The problem being solved

**[confirmed]** Automation rules exist today as single-field rules: one rule renames a description,
another adds tags, a third sets the person allocation. Editing a transaction that matches several of
them is noisy, the inspector is cramped, and the creation and editing surfaces are different. The
mission is to:

1. Combine compatible outputs into one multi-field rule, so "rename to Coffee, tag it coffee, split
   it 50/50" is one rule rather than three.
2. Give creation and editing one shared, roomier editor, used both from a transaction and from the
   standalone automations page.
3. Keep the matching model exactly as it is: rules match by description text, optionally narrowed by
   account and amount, and no transaction ever stores a link to a rule.
4. Fix a set of table-editing annoyances: nullable numbers, keyboard consistency across cell types,
   spreadsheet-style range selection, and inspector scrolling.

**[confirmed]** Automation UI changes need interactive HTML mockups approved by you before
implementation. Table interaction changes do not need mockups.

---

## 2. How rules match

The [domain model](domain-model.html) shows how MoneyFlow selects a rule for each field.

**[confirmed]** A rule matches exact description text and can require a particular account, amount
or both. For manual transactions, tags and allocations match the resolved alias name. Description
rules apply only to imported transactions. Tags can be added to the existing set or replace it. An
allocation sets all the person percentages together.

**[rule reach]** A match must also fall within the rule’s reach. For each field separately, a
specific transaction wins first, then the latest start date on or before the transaction date, then
all dates. Within a tie, account plus amount wins over account alone, then amount alone, then text
alone. Creation time and id settle any remaining tie. A transaction stores its values. MoneyFlow
recomputes the winner whenever it needs one.

## 3. Choosing how far a change applies

**[rule reach]** While you edit a cell, the inspector previews what Enter and leaving the row will
do. Enter saves the value and creates or updates a rule for that transaction. The rule copies only
the edited field from its winner, with your changes applied. For tags it keeps add or set mode,
removes the tags you unticked and adds the ones you ticked. With no winner, the new rule uses the
row’s new value. Clearing an ungoverned field creates no rule.

| Reach                 | What happens on Apply now                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Only this transaction | Keep the exception. Other transactions keep their values.                                                                       |
| From this date        | Start a version on this transaction’s date, including that day. Earlier transactions keep their previous rule.                  |
| All matching          | Edit the winning wider rule for this field, keeping its start date if present. If none exists, widen the new rule to all dates. |

**[rule reach]** MoneyFlow remembers both the reach and **Apply automatically when I leave the row**
for each user. When automatic application is on, changing the active row applies the selected reach.
Entering the inspector stays on the row. A clear can create an exception but never spreads
automatically. With automatic application off, you can leave and return to press **Apply now**. Each
edited field keeps its own pending choice. Only transactions whose values change are written.

## 4. Grouped rules, versions and exceptions

**[rule reach]** The inspector shows one card for each rule that wins a field, with exceptions
first. A rule can rename a description, set tags and allocate a payment together. An exception for
tags still lets the other rule supply the description and allocation.

For each field and set of conditions, there can be one rule for all dates and one per start date.
Specific transaction sets must be disjoint. Creating or widening a rule into an occupied position
combines it with the rule already there. A matching row outside the reach of every rule for a field
offers to join a specific set or widen a dated rule to all dates.

Before widening, the card counts transactions that would change. Newly covered rows gain added tags
and lose removed tags. **Also replace N exceptions** starts off. Selecting it removes covered
exceptions with the same conditions and applies the change in one undo step. Rules with more
specific conditions keep their rows. Narrowing to specific transactions keeps only the rows the rule
currently wins for each field. It leaves the values untouched.

## 5. Splitting and combining outputs

**[rule reach]** On a saved rule with multiple outputs, **Split** previews a new rule containing the
chosen output. Confirming copies the conditions and reach and leaves the remaining outputs on the
original rule. Every transaction keeps its values. You can edit the two rules independently.

Moving an output between existing rules requires identical conditions and reach. Combining a one-row
rule with a compatible wider rule can change other transactions. The inspector shows the count
before you combine them.

## 6. The shared rule editor

**[rule reach]** The inspector and Automations page share conditions, output badges, reach,
**Save**, **Cancel** and **Delete rule**. Save applies changes after showing the count. Deleting a
rule leaves the transactions alone. New rules made on Automations start at **All matching**. The
page lists rules for all dates, then dated rules, then a counted, collapsed group for specific
transactions.

An orange indicator in the inspector and on the toolbar means a value differs from its winner.
**Apply to this transaction** reconciles the row. A deliberate exception agreeing with its own rule
and a row with no winner both stay neutral.

Imports use the transaction date. A newly imported id cannot belong to an existing specific set.
Deleting a transaction or import removes its ids from those sets. A duplicate merge carries
membership to the surviving id. Empty sets and redundant exceptions disappear from active rules but
their records remain available for offline merges. Wider rules remain available for later imports
even when no current transactions match.

---

## 7. Table editing refinements

### Nullable numbers

**[saved plan]** Allocation and amount fields may be blank. Clearing either persists as blank and
survives reload. A blank allocation is shown as a dash and contributes zero to calculations. An
explicit zero is shown as 0%, not a dash, because it is an answered question.

**[saved plan]** You can type freely; the value is normalised when you leave the field. "a.1"
becomes 0.1, wholly non-numeric text becomes blank, negative allocations and allocations above 100%
stay as typed. Amounts keep valid negatives and respect the currency's precision. Invalid or
incomplete text never blocks moving to another cell.

**[saved plan]** Numeric cells use the same navigating / quick-edit / full-edit behaviour as the
description cell, including plain arrows and Alt+Arrow.

**[confirmed]** Agreed on 2026-10-14: while editing text in the description, date, amount or an
allocation, Left with the caret already at the start of the text, or Right with it already at the
end, saves and moves to the neighbouring cell, still editing. A held arrow stops at the edge rather
than running on, the first Left after entering an editor only collapses its whole-text selection,
and pickers and an open suggestion list keep their arrows (interaction contract TGI-CMD-011
amendment).

**[confirmed]** Requested on 2026-10-13: Delete and Backspace clear the selected cell without
opening its editor; typing still starts an edit. Amount and allocations become blank, tags become
empty, and the description loses its alias, so an imported row shows the bank's text again and a
manual row is blank. Date, account and status are required and are left alone. Clearing one cell is
an ordinary edit, with the same rule proposal typing would raise (interaction contract TGI-ACT-002
amendment).

**[confirmed]** Requested on 2026-10-13: with several cells selected, Delete clears every clearable
cell in the most recent rectangle, including rows scrolled out of view, and skips required ones. It
is one undo step and never offers a rule, because it is cleanup rather than an edit (interaction
contract TGI-COPY-005 amendment).

**[confirmed]** Requested on 2026-10-13: a key on a row never deletes the transaction. Deleting is
the "Delete selected transactions" command, on Cmd+Backspace (Ctrl+Backspace elsewhere) or in the
Cmd+K command palette, and always asks first; keeping a suspected duplicate is in the palette
(interaction contract TGI-ACT-003 amendment).

**[proposed]** Normalisation rules, implemented and tested in `src/lib/domain/numeric-text.ts`:

- Only digits, `.` and `-` matter. Letters, spaces, currency symbols, `%`, `+`, parentheses and `,`
  are ignored, so "a.1" is 0.1, "$1,234.50" is 1234.5 and "1,5" is 15. A comma is never a decimal
  separator.
- Text with no digit, such as "", "abc", "-" or ".", is blank.
- The value is negative when a `-` comes before the first digit: "--5" and "-.5" are negative, while
  "5-" and "1-2" ignore the later minus.
- The first `.` is the decimal point and later ones are ignored, so "1.2.3" is 1.23.
- Negative zero is 0. A number too large to store is blank.
- Amounts are then rounded to the currency's precision and stored as integer minor units; an
  allocation keeps its exact typed value.

**[proposed]** Decisions taken while implementing, recorded here so the automation work can follow:

- A blank amount is stored as an absent field. It is shown as a dash, contributes nothing to
  balances or settlement, sorts after every amount, is never a duplicate candidate on import, and
  never satisfies an amount-scoped rule. An "only if this amount" rule cannot be seeded from it.
- A blank allocation is an absent key; an explicit 0 is a stored 0. Both contribute 0% to
  calculations, so owner remainder and settlement treat them alike.
- A valid allocation is any finite number. The earlier ±100% limit (`specs/human-scratch.md`
  line 302) is superseded by the saved plan's "negative and above-100 allocations remain valid", and
  it no longer applies to rules either, so a rule can carry any value a cell can.
- Rules keep "blank counts as 0%": a rule's allocation set still omits zeros when it is applied, so
  applying a rule never distinguishes blank from an explicit 0. Only a direct cell edit stores an
  explicit 0.

### Action cells

**[saved plan]** Entering edit on the actions cell focuses the first button. Left and Right move
between buttons without wrapping, Enter or Space activates once, Escape returns to cell navigation,
and Alt+Arrow moves through the grid from inside the cell. Focus is always visible.

**[proposed]** The grid contract keeps Enter and Space on the actions cell for opening the inspector
(TGI-ACT-002, TGI-INSPCMD-001), so entering the cell is Tab, which the contract already uses to
reach its controls: Tab focuses the first button, Shift+Tab returns to the cell. Each action button,
the duplicate badge included, shows its own focus ring.

### Selection

**[saved plan]** Outside of editing, the grid behaves like a spreadsheet: clicking selects a cell,
Shift-click extends a rectangular range from the anchor, and dragging across cells selects a
rectangle. Browser text highlighting does not appear on non-edit cells. Inside an editor, native
cursor placement, text dragging and copying work as normal. Selection stays correct across
virtualised rows and when dragging to the edge scrolls the table.

**[confirmed]** Agreed on 2026-10-14: a selection is drawn as one outline per rectangle, centred on
the grid lines, and the active cell (where typing goes and arrows move from) is the untinted cell
inside the tinted range. There is no separate focus ring on grid cells; the active cell follows the
grid's own state, so it stays put when the window loses focus.

**[confirmed]** Requested on 2026-10-13: moving between cells with the keyboard scrolls the table so
the selected cell stays fully in view, below the sticky header and horizontally.

**[proposed]** While dragging, holding the pointer within 32px of the table's edge scrolls the
table, faster the closer it is to the edge, and the selection keeps following the cell under the
pointer, including beneath floating chrome such as the bulk-edit toolbar. Shift-click and drag move
only the far corner of the rectangle; the cell the range started from keeps keyboard focus, so the
next arrow key moves from it.

### Date input

**[confirmed]** Requested on 2026-10-13: the date cell is fully usable from the keyboard. The rules
below are **[proposed]**, written before implementation, and stay inside the grid contract
(`specs/016-transaction-grid-interaction-inspector/interaction-contract.md`, TGI-CMD-009 and
TGI-TAB-002):

1. **Typing.** A printable key on the date cell starts quick entry with that key; Enter or
   double-click starts full edit, which selects the whole date text. The text is read in the
   viewer's date locale when leaving the input, as today, and text that names no date keeps the
   editor open and marked invalid.
2. **Arrow adjustment.** In the text input, Ctrl+Up or Cmd+Up moves the date one day later and
   Ctrl+Down or Cmd+Down one day earlier. The step starts from the date the text currently names, or
   from the stored date when the text names none, and rewrites the text; it is saved on leaving like
   typed text. Plain and Alt arrows keep their grid meaning.
3. **Opening the calendar.** Tab from full edit opens the calendar and puts focus on the selected
   day. Inside it the calendar owns its keys: arrows move by day and week, Page Up and Page Down by
   month, Enter or Space picks the focused day, which saves it, closes the calendar and returns to
   cell navigation on the date cell.
4. **Closing the calendar and Escape order.** Escape closes only the topmost layer: the first Escape
   closes the calendar and returns focus to the date text with the typed draft intact; the next
   Escape cancels the edit and returns to cell navigation with the stored date; the next parks the
   grid as usual. Alt+Arrow inside the calendar never moves through the grid.

### Viewport

**[saved plan]** Opening, expanding or scrolling a long inspector never creates a page-level
scrollbar. The table keeps scrolling on its own at every supported viewport size with the inspector
open or closed.

---

## 8. Historical decisions recorded on 2026-10-11

Sections 2–6 supersede the original proposal and drift behaviour below.

**[confirmed]** You reviewed the editor mockup scenarios for ownership conflicts, split, mismatch
and pending edits and agreed with them:

- After a split, editing the split-out field updates its own rule by default, and rejoining it to
  the description rule is an explicit choice offered only while the conditions are still identical.
- Divergence between a rule and a transaction must be obvious. The marker is orange, not red, since
  it is information rather than an error.
- Editing one row without changing its rule is done by cancelling or not applying the proposal. The
  row then shows as divergent. A deliberate exception is accepted as indistinguishable from drift
  for now.
- Cell edits are written to the transaction before the rule proposal appears; the proposal concerns
  only the rule.
- **[implemented]** Divergence shows only in the inspector and as an orange dot on the toolbar's
  inspector toggle, with no cell markers, and Update new is inclusive of the reference date.

## 9. Historical questions from the saved plan

The rule reach specification resolves the reach, ownership and automatic application questions.

1. **[decided: inclusive, implemented]** Whether the Update new cutoff is inclusive of the same
   date, as the saved plan says, or strictly later, as your scratch file says.
2. Whether to approve the proposed ownership resolutions in section 4, or change them.
3. Whether to remember the Apply on blur preference separately for creating a rule and for changing
   an existing one, with the latter defaulting off, to avoid rewriting other rows on leaving a row.
4. **[implemented per the mockup]** Whether the remaining editor mockup scenarios at
   `mockups/rule-editor.html` are the design you want. Scenarios 4 to 7 are agreed; the rest are
   unapproved until you say otherwise.
