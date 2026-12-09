# Project rules

- Derive recipient bank names and SWIFT only through the shared Slovak IBAN directory in `src/lib/iban.ts`; keep this display-only so unknown banks never block payments or require schema changes.