# MessLedger Firestore Security Specification (Phase 0)

## 1. Master Source of Truth & Data Invariants

1. **Identity & PII Isolation (Split Collection)**:
   - Private PII (`email`, `phone`) is stored exclusively at `/users/{userId}/private/info`, readable and writable **only** by `request.auth.uid == userId`.
   - Shared mess documents (`/messes/{messId}`, `/messInvites/{inviteCode}`, `/claimTokens/{claimHash}`, `/messes/{messId}/members/{memberId}`) NEVER store raw `email` or `phone` PII.
   - `/messes/{messId}/memberUids/{uid}` is the **Master Authorization Gate** mapping a Firebase Auth UID to `{ uid, messId, role, memberId }`.

2. **Membership & RBAC Invariants**:
   - A user cannot access `/messes/{messId}` or any subcollection (`members`, `meals`, `completedDates`, `expenses`, `deposits`, `fixedBills`, `chatMessages`) unless `/messes/{messId}/memberUids/{request.auth.uid}` exists.
   - Roles are strictly `'super_admin' | 'manager' | 'member'`.
   - Self-joining via invite code MUST only grant `role == 'member'`.
   - Creating a new mess atomically creates `/messes/{messId}` (`createdByUid == request.auth.uid`) and `/messes/{messId}/memberUids/{request.auth.uid}` (`role == 'super_admin'`), enforced via `existsAfter()`.
   - Only a verified `super_admin` in `memberUids` can change another user's role, promote/demote roles, or create/delete monthly fixed bills (`seat_rent`, `service_charge`, `khala_bill`).
   - Only a `manager` or `super_admin` (`isMessManager`) can record/modify daily meals, completed dates, pool deposits, mark fixed monthly bills as paid (`cash` / `online`), approve pending pool expenses, resolve delete requests, add new members, or toggle member active status (and regular managers cannot pause a `super_admin`).

3. **Ledger & Chat Integrity Invariants**:
   - Regular members can create bazar expenses ONLY for their own `memberId` (`paidByMemberId == myMemberId` and `createdByUid == request.auth.uid`), and `pool` source expenses created by non-managers MUST start with `status == 'pending'`.
   - Regular members CANNOT hard-delete expenses; they can only request deletion (`deleteRequested: true`) on their own expenses (`paidByMemberId == myMemberId`).
   - Chat messages MUST bind `senderUid == request.auth.uid` and `senderMemberId == myMemberId` on creation; only the message sender or a `super_admin` can delete a chat message.
   - All `list` queries on shared subcollections MUST evaluate `request.auth.uid in resource.data.authorizedUids` with `authorizedUids` bounded (`1..30` items) and ZERO `get()`/`exists()` inside `allow list`.
   - Every document enforces `createdAt == request.time` on creation (immutable thereafter) and `updatedAt == request.time` on create and update.

---

## 2. The "Dirty Dozen" Attack Payloads

1. **Unauthenticated Spoof Write**: Unauthenticated request (`request.auth == null`) attempts to create `/messes/mess_1`. -> `PERMISSION_DENIED`.
2. **Self-Assigned Super Admin on Join**: Outsider or regular member joins `/messes/mess_1` via invite code and sets `role: 'super_admin'` in `/messes/mess_1/memberUids/{uid}`. -> `PERMISSION_DENIED`.
3. **Orphaned Mess Creation (Bypassing Atomicity)**: User creates `/messes/mess_99` without creating `/messes/mess_99/memberUids/{uid}` in the same batch. -> `PERMISSION_DENIED` (`existsAfter` check).
4. **Cross-User PII Blanket Read**: Signed-in User B attempts `get` on `/users/{userA}/private/info`. -> `PERMISSION_DENIED`.
5. **Unbounded Invite List Scraping**: Signed-in user calls `list` on `/messInvites` or `/claimTokens` to harvest invite codes. -> `PERMISSION_DENIED` (`allow list: if false`).
6. **Shadow Ghost Field Injection**: Mess member creates or updates an expense including undocumented ghost field `isAdminApproved: true`. -> `PERMISSION_DENIED` (`hasOnly` / `affectedKeys().hasOnly`).
7. **Regular Member Auto-Approving Own Pool Expense**: Regular member creates `/messes/mess_1/expenses/exp_1` with `source: 'pool'` and `status: 'approved'`. -> `PERMISSION_DENIED`.
8. **Regular Member Impersonating Another Shopper**: Regular member creates an expense with `paidByMemberId` belonging to another housemate. -> `PERMISSION_DENIED`.
9. **Unauthorized Hard Delete of Expense**: Regular member attempts `delete` on `/messes/mess_1/expenses/exp_1` instead of `deleteRequested: true`. -> `PERMISSION_DENIED`.
10. **ID Poisoning / Resource Exhaustion**: User creates `/messes/{1500-char-junk-id}` or injects a 2MB string into `body`/`description`. -> `PERMISSION_DENIED` (`isValidId()` + `.size()` limits).
11. **Timestamp Forgery / Immortal Field Mutation**: Member updates an expense changing `createdAt` or `createdByUid` alongside `deleteRequested`. -> `PERMISSION_DENIED`.
12. **Chat Sender Spoofing / Unauthorized Deletion**: Member A sends a chat message with `senderMemberId` of Member B, or tries to delete Member B's message. -> `PERMISSION_DENIED`.
