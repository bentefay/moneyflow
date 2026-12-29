---
name: import
description: CSV and OFX transaction import parsing. Use when working on files in src/lib/import/.
---

# Import Guidelines

## Flow

File Drop → Parse (CSV/OFX) → Column Mapping → Formatting → Preview → Import

## Money Handling

**All amounts stored as integers in minor units:**

```typescript
import { toMinorUnitsForCurrency } from "@/lib/domain/currency";

toMinorUnitsForCurrency(12.34, "USD"); // 1234 (cents)
toMinorUnitsForCurrency(1234, "JPY"); // 1234 (0 decimals)
toMinorUnitsForCurrency(1.234, "KWD"); // 1234 (3 decimals)
```

**Currency resolution order:** OFX CURDEF → Account → User default → Vault default → USD

## CSV Parser

Auto-detects: separator, headers, date/number formats.

## Duplicate Detection

Uses Levenshtein distance: date window ±3 days, amount tolerance 1 cent, description 80% similarity.

## Critical Rules

- Never trust user input - validate all parsed data
- Handle encoding: UTF-8, Latin-1, Windows-1252
- Preserve `originalRow` for debugging
- Handle negative formats like `(123.45)`
- Return structured errors, don't throw

## Testing

Test with real bank exports covering different date formats (US/EU/ISO), number formats, edge cases,
large files.

## Clipboard imports

- Grid paste and Imports → Paste share CSV session creation, preview and the virtualized
  `ImportTable`. Measure the scroll viewport with ResizeObserver to bound rendered rows as the
  layout changes. Keep the clipboard rows in the vault-scoped, in-memory transfer only.
- Only OFX sessions emit account-matching actions. CSV and paste use the selected account directly.
- Resolve the paste template from the encrypted vault preference independently of file recency.
  Validate the layout and account before immediate import.
- Replace a paste only through `commitPaste`. Check the batch fingerprint inside the vault action,
  exclude that batch from duplicate detection and use the alias-aware deletion and grouped import
  paths. Never walk the global undo stack to replace a batch.
- CSV and clipboard share amount layouts. `amount` treats negatives as debits, `invertedAmount`
  treats negatives as credits, and paired `debit` and `credit` mappings use column direction. Reject
  dedicated split rows with two nonzero values. When both signed Amount options are explicitly
  mapped, add their signed minor units. Keep raw cells unchanged.
- Map person percentages by active person ID. A blank leaves the share unspecified, while zero is
  explicit. A supplied split takes precedence over allocation rules during import. Keep other
  automation outputs and recheck people before replacing or committing a batch.
