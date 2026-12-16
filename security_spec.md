# AI BAC Firestore Security Specification

## 1. Data Invariants
1. Every document across all collections belongs strictly to a single verified Google-authenticated user (`ownerId == request.auth.uid` and `request.auth.token.email_verified == true`).
2. Document IDs on single-document operations (`get`, `create`, `update`, `delete`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
3. Timestamps (`createdAt`, `updatedAt`) are enforced server-side via `request.time`; `createdAt` and `ownerId` are immutable after creation.
4. Relational children (`questions` -> `exams`, `solutions` -> `questions`, `analyses` -> `lessons`, `lessonMaps` -> `lessons`, `attempts` -> `lessons`, `progress` -> `lessons`, `feedback` -> `analyses`) require the parent document to exist (`existsAfter(...)`) and belong to the same owner.
5. Terminal state locking: closed `attempts` (`status == 'مغلق'`), and `evolutionProposals` once `مطَّبق` or `مرفوض`, cannot transition back or be mutated arbitrarily.
6. Every string and array field has strict explicit size bounds (`<= MAX`) and allowed keys enforcement (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read/write**: Any read or write when `request.auth == null`.
2. **Unverified email write**: Authenticated user with `email_verified == false` attempting to create a `lessons` or `files` document.
3. **Cross-user spoofing on create**: Authenticated User A attempting to create a `lessons` doc with `ownerId: "user_B"`.
4. **Shadow/ghost field injection**: Creating a `files` document with all required fields plus `{ isAdmin: true }`.
5. **ID poisoning**: Creating `/lessons/` with a 200-character doc ID or invalid characters (`../hack`).
6. **Client timestamp forgery**: Creating a `lessons` doc with `createdAt: new Date('2020-01-01')` instead of `serverTimestamp()`.
7. **Owner transfer on update**: Updating an existing `lessons` doc to change `ownerId` or `createdAt`.
8. **Blanket list scraping**: Running a `list` query on `questions` without `where('ownerId', '==', uid)`.
9. **Orphaned relational write**: Creating a `questions` doc pointing to a non-existent `examId`.
10. **Denial-of-Wallet oversized payload**: Creating a `questions` doc with `originalText` > 8000 chars or `latex` array > 30 items.
11. **Terminal state bypass**: Updating an `evolutionProposals` doc whose status is already `مطَّبق` back to `معَّلق`.
12. **PII cross-user read**: Authenticated User A calling `getDoc` on `/users/user_B`.
