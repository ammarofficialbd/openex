# Openex Security Specification

## Data Invariants
1. Every document under `/users/{userId}` and its subcollections is strictly private to the authenticated owner (`request.auth.uid == userId`).
2. User `plan` is initialized to `'free'` on create and cannot be escalated by direct client mutation.
3. All document IDs match `^[a-zA-Z0-9_\-]+$` with maximum length 128 characters.
4. All strings enforce explicit `.size()` bounds and all arrays enforce bounded `.size()` limits (`sources <= 20`, `followUps <= 8`).
5. `ownerId` and `createdAt` fields are immutable after creation; `createdAt` and `updatedAt` must match server `request.time`.
6. No blanket `isSignedIn()` reads or client-delegated list filtering; every operation is path-bound to `userId == request.auth.uid`.

## Adversarial Test Cases (Dirty Dozen)
1. Unauthenticated read of `/users/alice/conversations/c1` -> DENIED.
2. Cross-user read of `/users/alice` by `bob` -> DENIED.
3. Self-assigning `plan: "pro"` on `/users/alice` creation -> DENIED.
4. Shadow field injection (`isAdmin: true`) on `/users/alice/spaces/s1` create -> DENIED.
5. ID poisoning (`/users/alice/conversations/` + 300-char ID) -> DENIED.
6. Forged `ownerId: "alice"` inside `/users/bob/conversations/c1` -> DENIED.
7. Mutating immutable `ownerId` or `createdAt` on conversation update -> DENIED.
8. Client-spoofed `createdAt` timestamp (`2020-01-01`) -> DENIED.
9. Oversized message `content` (> 60,000 chars) -> DENIED.
10. Unbounded `sources` array (> 20 items) -> DENIED.
11. Invalid `mode` enum value (`"godmode"`) -> DENIED.
12. Cross-user `list` query on `/users/alice/library` by `bob` -> DENIED.
