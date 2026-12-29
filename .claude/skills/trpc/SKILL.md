---
name: trpc
description: tRPC v11 API layer with Zod and Ed25519 auth. Use when working on files in src/server/.
---

# tRPC Guidelines

## Authentication

All authenticated procedures verify Ed25519 signatures:

- Verify signature matches pubkeyHash
- Verify timestamp is recent (prevent replay)
- Verify message matches request

## Database access

Use explicit RPCs for application data. The server role has no direct public table grants. Bind the
principal to the verified request, pass any delegation ID and recheck current membership in each
vault read, including subsequent pages. Keep future default grants closed. Run the upgraded pgTAP
checks after changing privileges.

## Delegated sessions

Full identity requests sign `/api/trpc`. A delegated session signs `/api/trpc#<delegationId>` and
sends that ID in `x-delegation-id`. Always claim the nonce for the verified signer before resolving
the principal. Check the actual procedure and vault input separately for each call in a batch. Keep
the allowlist in `src/server/trpc.ts` explicit. A new protected procedure requires full identity by
default. Filter list queries to the delegated vault and return the delegated session's wrapper.
Never return the permanent identity wrapper to a delegated signer.

Remembering defaults to Off. Delegations last 12, 24, 168 or 720 hours. Zero explicitly selects
until lock, with no absolute server expiry. Offline revocation is best effort. Realtime grants
minted through them have a capped expiry and a cascading foreign key. Member removal and wrapper
changes invalidate outstanding grants. For writes, lock the vault and verify active membership, key
version and any delegation inside the database transaction. Preserve the `CONFLICT` result for stale
versions so offline edits can be recovered. Removal replaces the full remaining roster's wrappers,
stores the encrypted previous key, and invalidates pending invitations atomically.

Run `tests/unit/server/session-router.test.ts` for signed routing checks and
`python3 tests/database/check-baseline.py` for isolated database assertions.

## Patterns

**Router:**

```typescript
export const vaultRouter = router({
  create: protectedProcedure
    .input(createVaultSchema)
    .mutation(async ({ ctx, input }) => { ... }),
});
```

**Schema:**

```typescript
export const createVaultSchema = z.object({
    name: z.string().min(1).max(100),
    encryptedSnapshot: z.string(),
    wrappedKey: z.string()
});
```

## Critical Rules

1. **Never trust client data** - always validate with Zod
2. **Never store unencrypted data** - all sensitive data comes pre-encrypted
3. **Verify signatures** - every mutation must be signed
4. **Check permissions** - verify user has vault access
5. **Use transactions** - wrap multi-step operations

## Error Handling

```typescript
throw new TRPCError({
    code: "NOT_FOUND", // or "FORBIDDEN"
    message: "Vault not found"
});
```
