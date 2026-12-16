# Security Specification — Luxury Watch POS & Business Management System

## 1. Data Invariants
1. **Default-Deny Perimeter**: Unauthenticated or unverified requests are rejected at the root catch-all.
2. **No Self-Role Escalation**: A newly authenticated user registering their own `users/{uid}` profile may only obtain `role: 'viewer'` (except the bootstrapped owner email `pragopkhammool@gmail.com` with `email_verified == true`), and may never modify their own `role` or `isActive` flag.
3. **Cost & Margin Isolation**: `productCosts` and `sales/{saleId}/itemCosts` contain sensitive supplier cost & profit margins. Read/write access is strictly limited to `['owner', 'admin', 'manager', 'accountant']`. Cashiers, Sales, Warehouse, and Viewers receive `PERMISSION_DENIED`.
4. **Immutable Ledgers**: `stockMovements`, `customerPriceHistory`, and `auditLogs` are append-only (`allow update, delete: if false` for non-admin; `allow delete: if false` globally).
5. **Terminal State Locking**: Once a `sale` reaches `completed`, `cancelled`, or `returned`, non-admin staff cannot modify its amounts, items, or status.
6. **Temporal Integrity & Path Hardening**: Every document ID matches `^[a-zA-Z0-9_-]{1,128}$`, every string enforces `.size()` bounds, and `createdAt`/`updatedAt` must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Product Read**: `get /products/N01` without auth -> `PERMISSION_DENIED`.
2. **Self-Assigned Admin Role on Registration**: `create /users/attacker_uid` with `{ role: 'admin', isActive: true }` -> `PERMISSION_DENIED`.
3. **Role Escalation via Profile Update**: Existing `cashier` runs `update /users/{uid}` with `{ role: 'owner' }` -> `PERMISSION_DENIED`.
4. **Cashier Cost Snooping**: Authenticated `cashier` runs `get /productCosts/N01` -> `PERMISSION_DENIED`.
5. **Viewer Writing a Sale**: Authenticated `viewer` attempts `create /sales/sale_1` -> `PERMISSION_DENIED`.
6. **Ghost Field Shadow Injection**: Authenticated `admin` creates `/products/P1` with extra `{ isSecretBypass: true }` -> `PERMISSION_DENIED` (`hasOnly` rejects).
7. **ID Poisoning**: `create /products/<1500_char_string>` -> `PERMISSION_DENIED` (`isValidId` rejects).
8. **Spoofed Email Unverified**: Request with `email: 'pragopkhammool@gmail.com', email_verified: false` -> `PERMISSION_DENIED`.
9. **Client-Spoofed Timestamp**: `create /sales/s1` with `createdAt` set to past year instead of `request.time` -> `PERMISSION_DENIED`.
10. **Mutating Completed Sale**: `cashier` attempts `update /sales/s_done` where `existing().status == 'completed'` -> `PERMISSION_DENIED`.
11. **Tampering Immutable Audit Log**: Even `admin` attempts `delete /auditLogs/log_1` -> `PERMISSION_DENIED`.
12. **Reading Another User's Private User Doc**: Non-admin `cashier` runs `get /users/other_uid` -> `PERMISSION_DENIED`.
