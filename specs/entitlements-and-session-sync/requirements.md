# Requirements: Entitlements & Session Sync (Website)

> Traces to the owner's brief (`website-entitlements-and-session-sync-spec-brief.md`) and two frozen contracts: the **Auth access-control spec** (top-level `entitlements: string[]` JWT claim, absent when empty) and the **Storage entitlement-gate spec** (authoritative `403 FORBIDDEN` envelope). This spec delivers three small, closely-related website changes; the backend services remain the only security boundaries.

## 1. Summary

Make the website's Storage UX entitlement-aware, unblock server-side logout revocation, and fix cross-tab email-verification staleness — all client-side, all UX-only, all without touching the backend services or the API Gateway.

1. **Entitlement-aware Storage UX** — hide Storage from Principals who lack the `"storage"` entitlement, and render a clean "no access" state (not a cryptic error) when such a Principal reaches a storage route directly.
2. **Logout sends the Bearer token** — attach `Authorization: Bearer <id_token>` to `GET /auth/logout` so the Auth service's `invalidateUserTokens()` actually revokes refresh tokens (currently dormant because the website sends no token).
3. **Cross-tab email-verification sync (bug fix)** — a tab holding a pre-verification session must recognise that email was verified in another tab, via the window `storage` event.

**Who benefits:** the platform owner (Storage is only surfaced to Principals who were granted the `"storage"` entitlement; logout gains defense-in-depth revocation) and Principals (no stale "verify your email" dead-end across tabs).

## 2. User Stories

### User Story 1 — Entitlement-aware Storage UX (Priority: P1)

As a Principal, I want Storage to appear in the navigation only when I hold the `"storage"` entitlement, and to see a clear "no access" message if I navigate to a storage route without it, so that I never see a cryptic 403.

**Independent Test:** Can be fully exercised with two tokens — one whose `entitlements` claim contains `"storage"` and one that does not (or has no `entitlements` claim). The entitled token shows the Storage nav item and renders the browser; the non-entitled token hides the nav item and renders the no-access state on direct navigation without any storage API call firing.

### User Story 2 — Logout sends the Bearer token (Priority: P1)

As a Principal, I want logging out to also revoke my refresh tokens server-side, so that a leaked/stolen refresh token cannot be reused.

**Independent Test:** Can be verified by observing the `GET /auth/logout` network request carries `Authorization: Bearer <id_token>` when a token exists, while the local token is still cleared and the cookie still cleared when no token exists.

### User Story 3 — Cross-tab email-verification sync (Priority: P1, bug fix)

As a Principal, after I verify my email in one tab, an already-open tab with a pre-verification session must stop redirecting to the email-verification gate and reflect the verified state.

**Independent Test:** Open two tabs on the same origin with the same pre-verification session. Verify email in tab B; observe tab A's in-memory token update via the `storage` event and the `/auth/email-verification-required` page auto-redirect to `/` without manual reload.

## 3. Acceptance Criteria

### Entitlement reading (US1)

- **AC-01:** Given a token whose `entitlements` claim is `["storage", "other"]`, when `getEntitlements()` is called, then it returns `["storage", "other"]`; given a token whose `entitlements` claim is **absent** (or not an array), then it returns `[]`.

- **AC-02:** `canUseStorage()` returns `true` **iff** `getEntitlements().includes("storage")` — exact, case-sensitive match. `["storage"]` → true; `["storage", "other"]` → true; `["storagex"]` → false; `["Storage"]` → false; `[]` → false; absent claim → false.

### Nav gating (US1)

- **AC-03:** Given a Principal (or Anonymous visitor) whose current token does **not** carry `"storage"`, when the page hydrates, then the "Storage" nav item is not rendered. Given an entitled Principal, it is rendered. The nav renders identically during SSR and initial client hydration (no hydration mismatch) — Storage visibility is gated behind a client-ready flag.

### Direct-navigation guard (US1)

- **AC-04:** Given a non-entitled Principal, when they navigate directly to `/storage`, `/storage/{principal_id}/`, or a deeper `/storage/{principal_id}/{path}`, then a clean "You don't have access to storage" state is rendered and **no** storage list/file API call is fired (no 403 request is made to the Storage service).

### 403 handling (US1)

- **AC-05:** Given a storage API response with HTTP status `403` (the Storage service's `FORBIDDEN` envelope), when `useStorageAPI` processes it, then the result is `{ success: false, forbidden: true, error: <no-access message> }` regardless of the response body, and the storage pages render the no-access state rather than the generic error state.

- **AC-06:** `app/middleware/auth.global.ts` is **unchanged** — the Route Guard remains authentication-only and contains no entitlement logic. (Verification method: empty `git diff app/middleware/auth.global.ts`.)

### Logout Bearer token (US2)

- **AC-07:** Given a Principal with an ID token, when logout is initiated, then the `GET /auth/logout` request carries `Authorization: Bearer <id_token>` (the token is captured **before** the local token is cleared).

- **AC-08:** Given a Principal with no token (or a token that was already cleared), when logout is initiated, then the `GET /auth/logout` request still succeeds without an `Authorization` header, the local token is cleared, and the server still clears the cookie (graceful degradation).

- **AC-09:** All other Auth API calls (login, register, verify-email, reset-password, forgot-password, refresh-token, resend-verification) remain unchanged — `useAuthAPI.fetchAPI` stays token-less for credential-based calls. (Verification method: `grep` confirms no Auth method other than `logout` gained an `Authorization` header.)

### Cross-tab sync (US3)

- **AC-10:** On the client only, a `window` `storage` event listener reacts when `localStorage['id_token']` changes **in another tab**: a new value updates the in-memory token; removal clears it. The listener is scoped to the `id_token` key and is registered at most once (no double-registration under HMR).

- **AC-11:** The controller exposes a reactive verified state (`emailVerified`) derived from the current in-memory token; `isEmailVerified()` remains available as an imperative function (the Route Guard's contract is preserved).

- **AC-12:** Given a stale tab on `/auth/email-verification-required`, when another tab verifies the email (causing `localStorage['id_token']` to be replaced with a token whose `email_verified` is `true`), then the stale tab auto-redirects to `/` without a manual reload.

## 4. Functional Requirements

### Entitlement reading (US1)

- **REQ-01:** `useAuthController` MUST expose `getEntitlements(): string[]` that decodes the current token (via the existing `jwtDecode`) and returns its top-level `entitlements` claim when it is an array, or `[]` when the claim is absent or not an array.

- **REQ-02:** `useAuthController` MUST expose `canUseStorage(): boolean` = `getEntitlements().includes("storage")` (exact, case-sensitive match — no substring, prefix, or allowlist).

- **REQ-03:** The nav's "Storage" item MUST be rendered only when `canUseStorage()` is true, gated behind a client-ready flag so SSR output and initial client hydration agree (no hydration mismatch).

### Direct-navigation guard (US1)

- **REQ-04:** `app/pages/storage/index.vue` and `app/pages/storage/[...path].vue` MUST render a clean "You don't have access to storage" state when `!canUseStorage()`, and MUST NOT fire any storage list/file API call in that state.

- **REQ-05:** The no-access state MUST be implemented at the **page** level. `app/middleware/auth.global.ts` MUST NOT be modified — the Route Guard stays single-purpose (authentication only).

### 403 handling (US1)

- **REQ-06:** `useStorageAPI` MUST detect a `403` HTTP status (by `response.status`, not by parsing the error body) and return a distinct no-access result — a typed `forbidden: true` signal plus a user-facing no-access message — instead of the generic `errorData.error?.message` ("Forbidden").

- **REQ-07:** The shared `Result<T>` type's failure variant MUST carry an optional `forbidden?: boolean` so the no-access signal can flow through the storage layer without string matching. The success variant and all existing failure usages remain valid (backward compatible).

- **REQ-08:** `useStorageController.getFileMetadata()` MUST propagate the `forbidden` signal through its "storage access refresh failed" path (currently it drops the signal and returns only `error`).

### Logout (US2)

- **REQ-09:** `useAuthController.logout()` MUST capture the current ID token **before** clearing local state, then pass it to `useAuthAPI.logout()`.

- **REQ-10:** `useAuthAPI.logout(idToken?)` MUST attach `Authorization: Bearer <idToken>` when a token is provided, and MUST NOT attach a header when it is absent (best-effort — no header still yields a successful logout with cookie clearing).

- **REQ-11:** `useAuthAPI.fetchAPI` MUST remain unchanged — no other Auth call gains an `Authorization` header.

### Cross-tab sync (US3)

- **REQ-12:** `useAuthController` MUST hold the in-memory ID token in a reactive `ref` (not a plain `let`) so derived state can react to cross-tab changes.

- **REQ-13:** On the client only, `useAuthController` MUST register a `window.addEventListener('storage', …)` handler that, when `event.key === 'id_token'`, sets the in-memory token ref to `event.newValue` (a new value updates; `null` clears). The `storage` event fires only in *other* tabs, so the writing tab never double-handles.

- **REQ-14:** The `storage` listener MUST be scoped narrowly to the `id_token` key, MUST be registered at most once (guarded against double-registration in HMR/dev), and needs no explicit teardown (SPA lifetime == app lifetime).

- **REQ-15:** The controller MUST expose a reactive `emailVerified` computed derived from the current token; `isEmailVerified()` MUST remain as an imperative accessor (used unchanged by the Route Guard).

- **REQ-16:** `app/pages/auth/email-verification-required.vue` MUST watch the reactive `emailVerified` state and auto-redirect to `/` when it becomes true (including on mount if already verified).

### Contract & documentation obligations

- **REQ-17:** This spec MUST document (in design.md) the two frozen contracts it consumes: the `entitlements` claim (Auth) and the `403 FORBIDDEN` envelope (Storage). It does not alter either.

- **REQ-18:** `canUseStorage()` MUST be documented as the **single source of truth** for "may this Principal use the Storage UI"; future storage features (upload/delete UI in Phase 1) MUST reuse it rather than re-deriving the predicate.

- **REQ-19:** The spec MUST document that an entitlement change propagates only on the target's next token refresh (staleness ≤ 1 hour); the website reads whatever the current token carries, and no propagation workaround is in scope.

### Traceability (AC → REQ → Task)

| AC | REQ | Task(s) |
|----|-----|---------|
| AC-01, AC-02 | REQ-01, REQ-02 | T2 |
| AC-03 | REQ-03 | T5 |
| AC-04 | REQ-04, REQ-05 | T6 |
| AC-05 | REQ-06, REQ-07, REQ-08 | T1, T3, T4 |
| AC-06 | REQ-05 | (invariance — empty `auth.global.ts` diff) |
| AC-07, AC-08, AC-09 | REQ-09, REQ-10, REQ-11 | T7 |
| AC-10 | REQ-13, REQ-14 | T9 |
| AC-11 | REQ-12, REQ-15 | T8 |
| AC-12 | REQ-15, REQ-16 | T10 |

## 5. Non-Functional Requirements

- **NFR-01:** No new npm dependencies. `jwt-decode` already covers token decoding; the `storage` event is a built-in browser API (no `BroadcastChannel`, no polling, no new package).

- **NFR-02:** Existing flows MUST remain unbroken: login, register, verify-email, reset-password, forgot-password, refresh-token, resend-verification, the re-authenticating modal, and the Route Guard.

- **NFR-03:** Nav gating MUST NOT cause an SSR hydration mismatch or console warning. The client-ready flag must make SSR and initial client markup agree.

- **NFR-04:** Website entitlement checks are **UX only** — hide + graceful message. The Storage service's 403 remains the authoritative gate; the website MUST NOT be treated as a security boundary.

- **NFR-05:** Logout MUST remain graceful: a missing/invalid token must not prevent local-token clearing or cookie clearing.

- **NFR-06:** Verification is `npm run build` (must pass) plus targeted manual checks; Cypress is used only where existing specs already cover a touched flow (see design §Testing Strategy). No new test infrastructure, no new Cypress suite, no unit-test framework.

- **NFR-07:** The `storage` listener MUST be client-only, key-scoped, single-registration, and must never mutate `localStorage` itself (it only reacts to other tabs' writes).

- **NFR-08:** The `storage` listener handler MUST be O(1) and trivially cheap (a single key comparison + a ref assignment); no debounce/throttle machinery is warranted.

- **NFR-09:** No token material MAY be logged or transmitted by any of these changes. The no-access conversion MUST NOT log the raw JWT or `Authorization` header (existing `console.error` paths are unchanged and already avoid the token).

## 6. Key Entities

| Entity | Definition | Relevance |
|--------|-----------|-----------|
| **Principal** | The authenticated cryptographic entity (who you are after login). | Holds the ID token whose `entitlements` claim drives Storage visibility. |
| **Entitlement** | A Principal-level capability string (e.g. `"storage"`), carried as the top-level `entitlements: string[]` claim; absent == empty. | `canUseStorage()` checks for the exact literal `"storage"`. |
| **ID Token** | The short-lived OIDC JWT decoded client-side; stored in `localStorage['id_token']` and an in-memory cache. | The source of both entitlements and `email_verified`. |
| **Route Guard** | The global navigation middleware (`app/middleware/auth.global.ts`) that enforces authentication and email verification. | Unchanged by this spec; its `isEmailVerified()` contract is preserved. |
| **Storage** | The file browser at `/storage/**` rendering Storage Items and the File Viewer. | Gated by `canUseStorage()` at the page level. |
| **File Viewer** | The display surface for a single file's metadata/download. | Surfaced inside `[...path].vue`; inherits 403 no-access handling via `useStorageAPI`. |

## 7. Assumptions

- The gateway continues to forward the end-user `Authorization` header to `GET /auth/logout` (per the Auth access-control spec's contract obligation), so the Bearer token added by this spec reaches the Auth service.
- The gateway's CORS configuration already allows the `Authorization` header (the website already sends it on `resend-verification` and every Storage call), so adding it to logout introduces no new preflight/CORS concern.
- `localStorage['id_token']` is the single client-side token store shared across tabs; the `storage` event is the correct and sufficient cross-tab sync mechanism.
- A Principal with a token lacking `"storage"` includes Anonymous visitors (no token → `getEntitlements()` returns `[]` → `canUseStorage()` false). Hiding Storage from Anonymous is correct and intended.
- The `email_verified` standard claim faithfully flips to `true` in the replacement token issued by `verify-email` (the existing verified behavior).
- The stale-tab scenario assumes the Route Guard already populated the in-memory token before the Principal landed on `/auth/email-verification-required`.
- Single user per browser origin; concurrent multi-user multi-tab use is out of scope (cross-tab sync assumes one Principal per origin).
- `useAuthController` state is a module-scope singleton. It MUST NOT be migrated to per-request/`useState` state without re-evaluating D6/D7/D8 (the reactive mechanism depends on module scope).
- The Auth service emits `email_verified` as a boolean; the website treats it strictly (`=== true`).
- `decodeToken` catches parse failures and returns `null` (existing behavior, preserved; all decoders fail closed on `null`).
- The website never calls `localStorage.clear()`; the `storage` listener therefore never needs to handle the `event.key === null` case (see EC-20).

## 8. Constraints

- **Technology:** Nuxt 3 + Vue 3 `<script setup lang="ts">`, Tailwind, Nuxt UI v4, `jwt-decode` v4. No new npm dependencies.
- **Client-only auth state:** the token lives in `localStorage`; the Route Guard already bails on the server (`import.meta.server`). Preserve this — no SSR token access, no SSR entitlement evaluation.
- **Type discipline:** strict TypeScript (per master AGENTS.md P16). The `Result<T>` change must be backward compatible.
- **No backend changes:** Storage, Auth, Identity, and the API Gateway are untouched. This spec is website-only.
- **Quality gates:** `npm run build` must pass. No new test infrastructure.
- **No root ADR files:** no architecture-significant decisions here; decisions are recorded in design.md only.
- **Rollback:** a redeploy (no feature flags). Each story is independently revertible at the file level.

## 9. Non-Goals (explicitly OUT of scope — brief §7)

- Role-based UI / `admin` console / `viewer` UI (role management is deferred).
- Switch-identity UI (deferred).
- Storage service changes (the entitlement gate is done; upload/delete/folder Phase 1 is a separate future spec).
- Gateway changes.
- Identity/Auth service changes.
- New storage features or UI beyond the existing browser.
- Any attempt to make the website a security boundary — the services remain authoritative.
- New test infrastructure (no vitest/jest; no new Cypress suite).

## 10. Edge Cases

### Entitlements

- **EC-01:** `entitlements` claim is a non-array (e.g. object/string) → `getEntitlements()` returns `[]` (fail closed → Storage hidden). The website does not crash on a malformed claim.
- **EC-02:** Near-miss entitlements (`"storagex"`, `"Storage"`, `"storage "`) → `canUseStorage()` false (exact match, no trimming, no case folding).
- **EC-03:** Multiple entitlements with one exact `"storage"` → true.
- **EC-04:** Entitlement revoked server-side but the current token still carries it → the website still shows Storage until the next token refresh (staleness ≤ 1 hour, accepted per frozen contract; no workaround).

### Nav

- **EC-05:** Entitled Principal's token refreshes to a token without `"storage"` mid-session → the nav computed (which reads the reactive token ref) re-evaluates and hides Storage on the next state change.
- **EC-06:** Storage hidden during SSR and initial hydration (client-ready flag false), then appears once for entitled Principals after `onMounted` — no flash of a broken nav, no hydration mismatch.

### Direct navigation

- **EC-07:** Non-entitled Principal hits `/storage` → the index page renders the no-access state (does not redirect into a 403-firing browser).
- **EC-08:** Non-entitled Principal hits `/storage/{principal_id}/...` → `[...path].vue` renders the no-access state and never calls `loadFilesAndFolders()`.
- **EC-09:** Entitled Principal loses the entitlement mid-session and an in-flight list/metadata call returns 403 → `useStorageAPI` surfaces `forbidden: true`; the page (and File Viewer) render the no-access message, not a generic "Forbidden".

### Logout

- **EC-10:** Logout with no token → no `Authorization` header, request succeeds, local token cleared, cookie cleared.
- **EC-11:** Logout with an expired token → header still sent best-effort; Auth service handles gracefully (its own behavior); local token cleared.
- **EC-12:** Token must be captured before clearing — a logout that clears first would send no header (the bug this spec fixes).

### Cross-tab sync

- **EC-13:** `storage` event with `event.key !== 'id_token'` (e.g. another app's key) → ignored.
- **EC-14:** `storage` event with `event.newValue === null` (another tab called `clearIdToken()`) → in-memory token cleared.
- **EC-15:** The writing tab does not receive its own `storage` event → no double-handling / no redundant state churn.
- **EC-16:** HMR re-evaluates the module → the listener is not registered twice (guarded by a window-level marker).
- **EC-17:** Stale tab is already verified when mounted → `email-verification-required` redirects immediately (watcher `immediate`).
- **EC-18:** `email_verified` present but not strictly `true` (e.g. a string `"true"`) → `emailVerified` stays false (the computed uses `=== true`; fail closed). The Auth service emits a boolean; this guards any future drift.
- **EC-19:** `storage` event with `event.newValue === ''` (empty string) → the token ref becomes an empty string; `hasIdToken()`/`isEmailVerified()`/`getEntitlements()` all treat it as falsy (no token, no entitlements, unverified).
- **EC-20:** `localStorage.clear()` in another tab fires `storage` with `event.key === null` → ignored (the listener only handles `'id_token'`). The website never calls `clear()`; if that ever changes, the listener must be revisited.
- **EC-21:** Corrupted/non-JWT `id_token` in `localStorage` → `decodeToken` returns `null` → all decoders fail closed (no entitlements, unverified, invalid token).
- **EC-22:** Concurrent logout (double-click or two tabs) → the first call captures and clears the token; subsequent calls send no `Authorization` header and still succeed (graceful). No further idempotency contract is required.
- **EC-23:** Two tabs refreshing the token concurrently → one may receive a 401 (existing behavior); the Route Guard handles refresh failure by redirecting to login. Accepted, unchanged by this spec.
- **EC-24:** The `email-verification-required` watcher fires on any `id_token` change (not only verification) → a `false` flip is a no-op; the redirect fires only on a `true` flip.
- **EC-25:** Entitlement revoked mid-session while the Principal is already on `/storage/**` → the already-loaded browser remains until the next list/metadata call returns 403 (≤ 1 request staleness, accepted); the nav hides Storage on the next reactive token change.
- **EC-26:** A `storage` event fires between the Route Guard and the storage page's `onMounted` → the page evaluates `canUseStorage()` in `onMounted` against the latest token, so the latest state wins. Mount order: Route Guard (authn) → page `onMounted` (entitlement check) → nav client-ready flag.

## 11. Success Criteria

- **SC-01:** A non-entitled Principal (or Anonymous visitor) sees no Storage nav item and, on direct navigation to any `/storage/**` route, sees "You don't have access to storage" with no storage API call fired.
- **SC-02:** An entitled Principal sees Storage in the nav and the browser works exactly as before.
- **SC-03:** A storage 403 (e.g. mid-session entitlement loss) surfaces the no-access state, not "Forbidden".
- **SC-04:** `GET /auth/logout` carries `Authorization: Bearer <id_token>` when a token exists; other Auth calls remain token-less.
- **SC-05:** Verifying email in tab B causes tab A (on the verification gate) to auto-redirect to `/` without reload.
- **SC-06:** `npm run build` passes; no new dependencies; `auth.global.ts` diff is empty; existing flows unaffected.

## 12. Glossary

| Term | Definition |
|------|-----------|
| **Principal** | The authenticated cryptographic entity; holds the ID token. Avoid "user". |
| **Entitlement** | A Principal-level capability string (e.g. `"storage"`) in the top-level `entitlements: string[]` claim. Absent == empty. |
| **ID Token** | The OIDC JWT decoded client-side (`jwtDecode`); persisted in `localStorage['id_token']` plus an in-memory cache. |
| **Route Guard** | `app/middleware/auth.global.ts` — the global navigation middleware (authentication only). |
| **Storage** | The `/storage/**` file browser. |
| **File Viewer** | The single-file display surface within the Storage browser. |
| **No-access state** | The clean "You don't have access to storage" UI rendered when `canUseStorage()` is false or a storage call returns `forbidden`. |
| **Client-ready flag** | An `onMounted`-set `ref` that is false during SSR and initial hydration, then true — used to gate client-only nav decisions without a hydration mismatch. |
| **Cross-tab sync** | The mechanism (window `storage` event) by which a tab updates its in-memory token when another tab writes `localStorage['id_token']`. |

## 13. Open Questions

No blocking ambiguities remain. The following supporting sub-decisions were not fixed by the brief; each is resolved with a recommended answer and materialised in design.md:

- **OQ-01 — How to represent the 403 "no access" signal (RESOLVED):** extend the shared `Result<T>` failure variant with an optional `forbidden?: boolean` (backward compatible, type-safe, no string parsing) rather than a sentinel error string or a storage-only result type. Recommended: optional `forbidden` flag (brief D4 explicitly says "prefer status, do not parse strings").

- **OQ-02 — Reactive source for US3 (RESOLVED):** convert the module-level in-memory `idToken` from a plain `let` to a `ref`, hydrate it eagerly on the client, and derive `emailVerified` as a `computed`. Recommended: eager hydration (avoids mutating a reactive dependency inside a computed getter); `isEmailVerified()` becomes an imperative alias of `emailVerified.value` so the Route Guard is untouched.

- **OQ-03 — `storage/index.vue`'s existing setup-time redirect (RESOLVED):** restructure to `onMounted` + a `noAccess` flag so the page can render the no-access state before redirecting entitled Principals. Recommended: restructure; this also removes a server-side `navigateTo` from setup (aligning `index.vue` with `[...path].vue`, which already redirects in `onMounted`). No SEO impact — `/storage/**` is already `robots: false`.
