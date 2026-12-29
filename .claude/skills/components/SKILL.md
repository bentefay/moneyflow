---
name: components
description:
    UI component patterns for React 19, shadcn/ui, and Tailwind. Use when working on files in
    src/components/.
---

# Components Guidelines

## Patterns

- `"use client"` only if using hooks/interactivity
- Export interface with `Props` suffix, document props with JSDoc
- Always include optional `className` prop, use `cn()` for merging

## Styling

- Tailwind only - no CSS modules or styled-components
- Use shadcn/ui tokens: `text-muted-foreground`, `bg-background`, etc.
- All components must support dark mode via `dark:` prefix

## State

- **Local**: `useState` for UI-only state (dropdowns, modals)
- **CRDT**: `useVaultAction`/`useActiveTransactions` for data mutations
- **URL**: `useSearchParams` for filters that should persist

## Performance

- `useMemo`/`useCallback` for expensive computations and callbacks to memoized children
- Virtualize long lists (TransactionTable already does this)
- Avoid inline object/array literals in JSX props

## Transaction grid

- Keep the cursor block stable when focus moves within it. Bind row callbacks inside the memoized
  row projection. The overlay owns range edges. The active editor must continue to refresh its
  portal listeners when the table renders.

- Bulk tags use row checkboxes. Add keeps existing assignments. Remove, Replace and Clear are
  explicit choices, and one vault action covers the entire selection.
- An unmodified click opens Account, Tags and Status. Dragging and modified clicks keep grid
  selection. Text and numeric editors retain double-click entry and native text selection.
- In the inline Tags picker, Space or click toggles the highlighted tag or stages creation and
  clears the search. Enter confirms through the grid, Tab traverses, and Escape discards the draft.
  Ignore spaces, hyphens and underscores for inline matching only. Preserve tag spelling.
- Account, Tags and Status hand fresh plain arrows to the grid at caret and result boundaries.
  Continue editing in the destination. Moving past a highlight never selects it.
- The shared description popup is anchored to its gridcell. Escape returns to the draft. On
  confirmation resume the original Tab or arrow movement, or select the saved cell for Enter and
  pointer edits. Keep the popup's own keys separate from the original navigation request.

## Accessibility

- Semantic HTML, aria-labels on icon-only buttons
- Keyboard navigation, focus management in modals

## Keyboard shortcuts and commands

- Every shortcut is a command in the registry (`src/lib/commands`). The palette (Cmd/Ctrl+K), the
  keyboard bindings and the `?` cheat sheet all read it, so never add a bare `keydown` listener for
  a page shortcut. Component-local keys (Escape in a popup, the grid's own cell keys) stay local.
- Define a command's id, title, keywords and shortcut in `src/lib/commands/catalog.ts`; register its
  behaviour while mounted with `useCommands` from `@/components/features/commands`, passing a
  memoised array. Use `when` for availability ("a row is selected") rather than registering
  conditionally.
- Bindings use tinykeys syntax (`$mod+KeyK`, `Alt+KeyN`, `[Shift]+?`, `g t`). A binding without
  Cmd/Ctrl/Alt never fires in a text field or the grid; a modified one fires in a text field only
  with `inTextEntry: true`. `$mod` is Cmd on a Mac and Ctrl elsewhere; `alsoKeys` are bound but not
  listed (Undo keeps Ctrl+Z and Cmd+Z on every platform). Do not take Cmd+N/T/W or plain Cmd+F.
- Keys the grid handles itself are listed as `GRID_REFERENCE_COMMANDS` so the cheat sheet stays
  complete; update them alongside `table-model/grid-key-intent.ts`.

- The duplicate badge counts active nested copies. Compare transaction fields against the original,
  excluding import metadata. Resolve by nested ID within the parent. Bulk review snapshots copies
  under checked rows when opened and applies one undoable vault action.
