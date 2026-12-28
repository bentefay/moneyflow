---
description: Public branding and compatibility identifiers
paths:
    - "src/**"
    - "README.md"
---

# Branding

Use MoneyThread for visible product labels, page metadata, passkey relying-party display names, and
recovery-phrase account labels. The canonical public domain is moneythread.me.

Retain existing moneyflow technical identifiers: localStorage and IndexedDB keys, cryptographic
domain/context/salt strings, JWT issuer, database/project/repository identifiers and test seams. A
display-name rebrand does not authorize migrating persisted data or changing security contexts.
Changing a domain does not migrate existing passkeys or browser storage to that domain.
