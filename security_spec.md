# ORBIS SIGN Security Specification (Phase 0)

## 1. Data Invariants
1. Every document in `/users/{uid}` and all nested subcollections (`settings`, `certificates`, `signingHistory`) is strictly owned by `uid == request.auth.uid` with `request.auth.token.email_verified == true`.
2. Users cannot read, list, create, update, or delete any document under another user's `{uid}`.
3. `/users/{uid}` is never listable (`allow list: if false`) to prevent user enumeration and PII exposure.
4. No certificate passwords, private keys, or raw `.p12` binary payloads may ever be written to Firestore.
5. All `createdAt`, `importedAt`, and `updatedAt` timestamps must equal `request.time`.
6. Immutable fields (`uid`, `ownerId`, `createdAt`, `importedAt`) cannot be altered on update.
7. Subcollection documents (`settings`, `certificates`, `signingHistory`) require the parent `/users/{uid}` document to exist.
8. Terminal `signingHistory` records (`status` in `['signed', 'failed', 'unavailable']`) are immutable once written (only `delete` is permitted by owner).

## 2. Dirty Dozen Adversarial Payloads
1. **Cross-Tenant Profile Read**: User B attempts `get(/users/userA)`. Expected: `PERMISSION_DENIED`.
2. **User Collection Enumeration**: Signed-in user attempts `list(/users)`. Expected: `PERMISSION_DENIED`.
3. **Unverified Email Write**: User with `email_verified: false` attempts to create `/users/uid`. Expected: `PERMISSION_DENIED`.
4. **UID Spoofing on Profile Create**: User A attempts to create `/users/userA` with `uid: "userB"`. Expected: `PERMISSION_DENIED`.
5. **Shadow Field Injection**: User A attempts to create a certificate with extra field `p12Password: "secret"`. Expected: `PERMISSION_DENIED`.
6. **ID Poisoning**: User A attempts to create `/users/userA/certificates/invalid$id..` or >128 char ID. Expected: `PERMISSION_DENIED`.
7. **Client Timestamp Forgery**: User A attempts to create a certificate with backdated `importedAt`. Expected: `PERMISSION_DENIED`.
8. **Cross-Tenant Certificate List**: User B queries `/users/userA/certificates`. Expected: `PERMISSION_DENIED`.
9. **Owner Transfer Attack**: User A attempts to update `ownerId` on an existing certificate to `"userB"`. Expected: `PERMISSION_DENIED`.
10. **Value Poisoning on Update**: User A attempts to update certificate `name` to a 5,000-character string or boolean. Expected: `PERMISSION_DENIED`.
11. **Terminal History Mutation**: User A attempts to update a `failed` signing history entry to `signed`. Expected: `PERMISSION_DENIED`.
12. **Orphan Subcollection Write**: User attempts to write `/users/uid/certificates/cert1` when `/users/uid` does not exist. Expected: `PERMISSION_DENIED`.
