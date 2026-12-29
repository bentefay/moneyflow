---
name: crypto
description: Client-side cryptography with libsodium. Use when working on files in src/lib/crypto/.
---

# Crypto Guidelines

**All crypto happens client-side. Server NEVER sees plaintext.**

## Architecture

- Seed phrase (128-bit) → Ed25519 keypair (signing) → X25519 keypair (encryption)
- Vault key (random 256-bit) wrapped with user's X25519 public key
- Vault data and wrapped keys encrypted with XSalsa20-Poly1305 (`crypto_secretbox` / `crypto_box`)
- Presence payloads encrypted with XChaCha20-Poly1305 (`crypto_aead_xchacha20poly1305_ietf`)

## Session and vault keys

- A fixed remember duration limits both the full unlock and saved access. Anchor it to the last full
  unlock, including when changing vaults. Activity resets only the inactivity timer. Check both
  deadlines before counting new activity and use the protected lock path for pending edits.

- Keep the full unlock in document memory. Only a delegated signing and encryption pair for one
  vault may persist after explicit opt-in. Encrypt this record in localStorage with the
  non-exportable browser key in IndexedDB. Discard old sessionStorage credentials. Check the shared
  idle deadline on restore. Lock clears the encrypted credential across tabs and preserves vault
  edits. The database holds the session-specific wrapped vault key and checks the selected lifetime.
- A passkey needs online assertion verification. Never cache the PRF result or the server's wrapped
  identity locally. Lock preserves encrypted IndexedDB history and pending edits.
- Every authorized member can recover the same symmetric vault key. On removal the owner generates a
  fresh key, seals it separately to each remaining recipient and wraps the previous key with the new
  one. Server-side removal and key-version advancement must be atomic.
- Invite lookup and redemption use separate key material. Sign the canonical invitation statement on
  the joining client. Keep the invitation secret in the URL fragment.

## Critical Rules

1. **Never log keys or sensitive data** - not even in development
2. **Use libsodium** - don't implement crypto primitives
3. **Async everywhere** - all functions async (libsodium-wrappers)
4. **Constant-time comparisons** - `sodium.compare` for secrets
5. **Zeroize secrets** - `sodium.memzero` when done
6. **Type-safe keys** - use branded types (VaultKey, SigningKey)

## Common Pitfalls

- Don't use `crypto.randomBytes` → use `sodium.randombytes_buf`
- Don't concatenate key material → use proper KDFs
- Don't store keys in localStorage without encryption
- Don't forget `await sodium.ready` before operations

## Testing

Use property-based tests for roundtrip verification with fast-check.
