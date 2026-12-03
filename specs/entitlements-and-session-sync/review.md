# Adversarial Spec Review: Entitlements & Session Sync

I reviewed `requirements.md`, `design.md`, and `tasks.md` against the review categories. The spec is unusually thorough, but **many implementability and design gaps remain** — some of them material. Below are findings ordered by category, each with severity.

---

## 1. MISSING REQUIREMENTS

### F-01 — No Given/When/Then format on several ACs
- **Category:** Missing Requirement (Implementability)
- **Severity:** High
- **Finding:** AC-02, AC-03, AC-06, AC-07, AC-08, AC-09, AC-10, AC-11 are narrative "then" statements or plain assertions, not `Given/When/Then`. AC-06 ("`auth.global.ts` is unchanged") and AC-09 ("all other Auth calls remain unchanged") are non-functional, not behaviorally testable — a reviewer can't derive a test from them. AC-11 has no Given/When.
- **Suggestion:** Rewrite each to strict G/W/T with observable outcomes. For AC-06/AC-09, split into "Given X, when Y, then no diff/no header is observed" or move them to NFRs with a concrete verification method (e.g., "empty git diff on file").

### F-02 — No traceability matrix between AC/REQ and tasks
- **Category:** Missing Requirement (Implementability)
- **Severity:** Medium
- **Finding:** Tasks list "References" but there is no consolidated AC↔REQ↔Task matrix. AC-01, AC-02, AC-03, AC-12 are referenced only implicitly. AC-05's "regardless of the response body" clause has no test in tasks.
- **Suggestion:** Add a traceability table (AC → REQ → Task → Verification). This is also flagged in review category 5.

### F-03 — Edge cases for `event.newValue` on `storage` event aren't fully reconciled
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** EC-14 covers `newValue === null`. But `event.newValue` can also be `""` (empty string) if any code wrote `localStorage.setItem('id_token', '')`. The design/tasks say `idToken.value = event.newValue` unconditionally — that leaves the token as an empty string, which is *not* null but will fail decode later. Behavior is undefined: does `hasIdToken()` return true on `""`? Does `getEntitlements()` crash?
- **Suggestion:** Add an explicit edge case: empty-string `newValue` is treated as "cleared" (or `hasIdToken()` returns false for falsy). Document the chosen behavior.

### F-04 — Cross-tab sync doesn't handle **`storage` events fired while on the Storage page or Route Guard is mid-flight**
- **Category:** Missing Requirement (Risk)
- **Severity:** Medium
- **Finding:** No story/AC describes what happens when `id_token` changes in another tab while the user is on `/storage/**` or mid-navigation. If token updates to one *without* storage, the nav computes correctly (EC-05), but the storage page has no watcher to flip `noAccess`. The user keeps the loaded browser until the next 403.
- **Suggestion:** Either add an AC for reactive entitlement loss on the storage page (watch `canUseStorage` → flip `noAccess`), or explicitly accept the ≤-one-request staleness in the Edge Cases section.

### F-05 — Non-Functional: Observability is entirely missing
- **Category:** Missing Requirement (NFR)
- **Severity:** Medium
- **Finding:** No mention of logging/telemetry when a 403 is converted to a "no access" state, or when cross-tab sync fires, or the logout Bearer header. If real 403s are silently rendered as a UX message, ops has no way to detect server-side entitlement bugs.
- **Suggestion:** Add an NFR requiring a console-safe log (no token) or a future telem hook when a `forbidden: true` result surfaces, so we can distinguish "user genuinely lacks entitlement" from "backend gate misbehaving."

### F-06 — No NFR for `storage` listener performance / event spamming
- **Category:** Missing Requirement (NFR)
- **Severity:** Low
- **Finding:** A `storage` write fires events; if some other library writes `localStorage` frequently, the listener runs on every event (even if key filters). No debounce/throttle contract, no upper-bound on handler cost.
- **Suggestion:** State either "handler is trivially cheap and no throttling required" or "may be invoked > 10x/sec; keep decoding out of the handler path."

### F-07 — Logout: no behavior spec for concurrent logout (double-click / concurrent tabs)
- **Category:** Missing Requirement (Risk)
- **Severity:** Medium
- **Finding:** `logout()` captures token, clears it, then calls `api.logout(token)`. Double-click calls `api.logout` twice, second with `undefined`. What is the expected UX? Two network calls? One? An idempotency requirement? Not specified. Cross-tab: if Tab B logs out while Tab A holds the token, only `id_token` is removed — Tab A's `storage` listener will clear its in-memory token (good), but does it trigger Tab A's own network logout? Not addressed.
- **Suggestion:** Add an AC: "Given logout is already in-flight, subsequent invocations are no-ops (or share the in-flight promise)." And clarify cross-tab logout semantics.

### F-08 — Direct-navigation guard doesn't address authenticated-but-not-entitled **+ unauth race**
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** The Route Guard runs first (auth-only). Then the storage page's `onMounted` checks `canUseStorage()`. But the in-memory token is now hydrated eagerly (D7), which means it can be present at hydration **before** the guard's `isEmailVerified()` has run — or, worse, a tab that hydrated with a stale `localStorage` token that has since been *removed* by another tab but whose local `localStorage` is still stale. Timing between hydration, `storage` listener firing, guard, and page `onMounted` is unspecified.
- **Suggestion:** Explicitly document the mount order (guard → page `onMounted` → client-ready flag) and add an edge case for "storage event fires between guard and page mount."

### F-09 — No acceptance criterion for **what the no-access state looks like** (assistive tech, i18n)
- **Category:** Missing Requirement
- **Severity:** Low
- **Finding:** "Clean 'You don't have access to storage' state" — no a11y role, no aria-label on the lock icon, no text-copy requirements, no i18n. Copy is stated once in requirements but not codified.
- **Suggestion:** Add an AC: "The no-access state exposes an accessible heading and a status landmark; the message is vertically rendered without layout shift; copy is verifiable as an exact string."

### F-10 — No requirement about back-button behavior after cross-tab redirect
- **Category:** Missing Requirement
- **Severity:** Low
- **Finding:** `email-verification-required.vue` uses `navigateTo('/')`. That's a push (default in Nuxt) unless `replace: true`. The user hitting back returns to the verification gate, which re-redirects — a loop.
- **Suggestion:** Either require `navigateTo('/', { replace: true })` or add an edge case handling the back-button behavior.

---

## 2. UNSTATED ASSUMPTIONS

### F-11 — Assumption that `email_verified` is **boolean** in the token, never string `"true"`
- **Category:** Unstated Assumption
- **Severity:** High
- **Finding:** The `emailVerified` computed does `decoded?.email_verified === true`. OIDC allows a string serialization in some deployments. If the Auth service ever serializes it as `"true"`, this silently returns false foreveryone. The claim's type is not documented in the "Key Entities" or the contract obligations.
- **Suggestion:** State the concrete claim type in the Auth contract obligations ("`email_verified: boolean`") and add an edge case for the string variant.

### F-12 — Assumption that `jwtDecode` **never throws** on a malformed token
- **Category:** Unstated Assumption
- **Severity:** High
- **Finding:** `jwtDecode` throws `InvalidTokenError` on malformed input. The design's `getEntitlements()` and `emailVerified` computed call `decodeToken(token)` with no `try/catch`-visible handling; the spec assumes `decodeToken` returns `null`. But no requirement or design snippet shows `decodeToken` catching.
- **Suggestion:** Explicitly specify `decodeToken` must catch and return `null` on parse failure, and add an edge case for a corrupted `localStorage['id_token']` and a non-JWT string.

### F-13 — Assumption about how storage events fire when `localStorage.clear()` is used
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** `localStorage.clear()` fires `storage` events with `event.key === null`. That would fall through `event.key === 'id_token'` and be **ignored** — so another tab calling `localStorage.clear()` will *not* clear the in-memory token, breaking EC-14's spirit. Is `clear()` used anywhere in the app? Not stated.
- **Suggestion:** Add explicit handling: `if (event.key === null) { /* token was possibly cleared */ }` — or explicitly document that the app never calls `localStorage.clear()` and adding a note that this is a hard assumption.

### F-14 — Assumption that `useAuthController` is a **singleton** (module-scope state)
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** The design places `idToken`, `emailVerified`, and the `storage` listener at module scope. This works because the composable is effectively a singleton. If `useAuthController()` is ever wrapped in a Nuxt `useState()` (common Next/Nuxt idiom), the whole reactive mechanism breaks. This assumption isn't stated.
- **Suggestion:** Add to §7 Assumptions: "`useAuthController` is a module-scope singleton; no request-scoped / per-instance state; do not migrate to `useState` without re-evaluating D6/D7/D8."

### F-15 — Assumption that `fetchAPI` merges headers (doesn't overwrite on `Authorization: undefined`)
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** `logout` spreads `...(idToken && { Authorization: ... })`. If `fetchAPI` internally does `{ ...defaultHeaders, ...opts.headers }`, then when `idToken` is null the key is absent (good). But if any downstream wrapper sets `Authorization: undefined` explicitly, `fetchAPI` may or may not strip it. The spec assumes "absent key = absent header" without inspecting `fetchAPI`.
- **Suggestion:** Document `fetchAPI`'s header-merging contract in a "consumed internal contract" and confirm no `Authorization` header is emitted when `idToken` is falsy (verify with a network tab check in the VERIFY step).

### F-16 — Assumption that SSR never evaluates `canUseStorage()`
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** Design §8 says "`index.vue` and `[...path].vue` evaluate `canUseStorage()` in `onMounted`." But if a template binding ever references `canUseStorage()` reactively before mount (e.g. `v-if="!canUseStorage()"` in the template slot that renders `StorageNoAccess`), the client render happens before mount and both server and client hydrate with `false` — fine — but the design does not *forbid* template references. This is a latent trap that an agent may trip while implementing F-04 (reactive entitlement loss).
- **Suggestion:** Add a design rule: "`canUseStorage()` MUST NOT be called from templates; page state MUST flow through explicit refs (`noAccess`)."

### F-17 — Assumption that the gateway's `GET /auth/logout` doesn't strip `Authorization` on cookie-only path
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** §7 assumes the gateway forwards the `Authorization` header to `GET /auth/logout`, "per the Auth spec's contract obligation." That's a *cross-spec* link. If the gateway config is pathRule-scoped and `GET /auth/logout`'s rule doesn't forward auth headers, the fix silently no-ops in production.
- **Suggestion:** Add a concrete pre-verification step / integration test: "Confirm `GET /auth/logout` passes an `Authorization` header through the gateway (manual dev network trace + gateway config review)." This should be an explicit task, not an assumption.

### F-18 — Assumption that `canUseStorage()` is called "after hydration" without a documented guarantee
- **Category:** Unstated Assumption
- **Severity:** Low
- **Finding:** Nav's `isClientReady` flips in `onMounted`. But `canUseStorage()` reads the ref which was hydrated at module scope. If the module was *imported* on the server (it is — the composable is imported and used by the guard on the server... wait, guard bails on server), the module-scope hydration is guarded by `import.meta.client`. Is there any path where the module is imported but `window` isn't yet available and `import.meta.client` is `true`? Not stated.
- **Suggestion:** Clarify in design that the module-scope hydration runs in the browser only, and that `import.meta.client` is true from module evaluation time onward.

---

## 3. DESIGN GAPS

### F-19 — Circular-dependency claim (D5) is asserted but not verified
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** D5 says "capturing at the controller avoids a circular dependency (`useAuthAPI` must not depend on `useAuthController`)." But `useAuthAPI.logout` is called by the controller; if `useAuthAPI` were ever imported by the controller and then needed the controller back, there'd be a cycle. The design avoids it by passing the token as a parameter. Fine — but no test confirms `useAuthController` does not leak into `useAuthAPI` via auto-imports. No consequence listed for "what if future code calls `useAuthAPI.logout()` directly."
- **Suggestion:** Document the invariant: "`useAuthAPI.logout` is always called from `useAuthController`; direct callers must supply the token." Or add a lint/comment.

### F-20 — `useStorageAPI` may be used for multiple endpoints; the 403 branch replaces the entire error path
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** `fetchAPI` covers all storage endpoints. The 403 branch returns a *generic* "no access" message. But a 403 could theoretically come from a different cause (e.g., storage access token refresh denied) — the design assumes *all* 403s from Storage mean "no entitlement." If Storage returns 403 for an expired-credential path in the future, the message would be wrong.
- **Suggestion:** State the contract: "All `403`s from Storage mean FORBIDDEN-no-entitlement; the Storage service contract guarantees this." Add to "Contract Obligations."

### F-21 — `StorageNoAccess.vue`: "hide the existing browser/list otherwise" is vague
- **Category:** Design Gap
- **Severity:** Low
- **Finding:** §5.6 for `[...path].vue` says "template renders `StorageNoAccess` when `noAccess`, hiding the browser/list otherwise." "Otherwise" is confusing — it should be "unconditionally" or "when `!noAccess`." Two branches, or one? Ambiguous.
- **Suggestion:** Rewrite as: "template renders `<StorageNoAccess v-if="noAccess" />` and the existing browser otherwise (`v-else`)."

### F-22 — Error handling: `StorageNoAccess` is only for the *page*; File Viewer keeps "existing error UI"
- **Category:** Design Gap
- **Severity:** Low
- **Finding:** Design says the File Viewer "existing error UI displays the same no-access message for a 403 metadata call (no structural change needed there)." That means the no-access message flows through the *red error* visual instead of the clean "no access" visual — inconsistent with US1's intent ("not a cryptic error"). The 403 in-flight path is now *less* consistent than the page-level check.
- **Suggestion:** Either (a) render the same `StorageNoAccess` in the File Viewer on `forbidden`, or (b) explicitly accept the red-error variant for the mid-flight case and state the rationale.

### F-23 — No explicit invocation contract for `refreshToken`
- **Category:** Design Gap
- **Severity:** Low
- **Finding:** AC-09 excludes `refresh-token` from the Bearer addition. Design notes it. But `refreshToken()` will *now* also receive the new reactive `idToken` ref; if any of its internal logic reads `getIdToken()` mid-flight, a concurrent `storage`-event mutation could push a different token in mid-refresh. Not addressed.
- **Suggestion:** Note the invariant: `refreshToken()` captures its outgoing token synchronously; `storage` events cannot interleave a Vue tick with a synchronous read. Consider documenting async-tick behavior.

### F-24 — HMR guard uses string key on `window`
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** D8 uses a string `__from_the_hart_id_token_storage_sync__` on `window`. This collides with SSR-injected globals or another app on the same origin (unlikely but possible if embedded). Also, if two micro-frontends run on `window`, overloading `window` is fragile. A `Symbol.for()` only helps if all modules import it — the string is a global namespace, not private state.
- **Suggestion:** Either accept "single-tenant per origin" explicitly or use a namespaced object `window.__fth__ = window.__fth__ || {}`. Also add a note that this marker MUST NOT be used as a reactive signal.

### F-25 — No rationale for `computed` vs `ref` for `emailVerified`
- **Category:** Design Gap
- **Severity:** Low
- **Finding:** The `emailVerified` computed is derived from `idToken.value`. Design D7 says "computed so it stays in sync." Fine. But the design does not explain why not a `ref` updated by the `storage` listener and by `setIdToken`/`clearIdToken`. Rationale is implicit.
- **Suggestion:** Add a one-sentence "why computed over ref" under D7's Rationale.

### F-26 — Design §5.5 preserves `closeMenu` semantics but doesn't verify `items` reactively updates `onSelect` handlers
- **Category:** Design Gap
- **Severity:** Low
- **Finding:** `items` is now a `computed` returning `[base]`. Every invocation of `items` constructs new function references (`closeMenu` is stable, but `onSelect` callbacks in objects are recreated per call if written as arrows). If they're stable function refs from `closeMenu`, fine. No test/assertion.
- **Suggestion:** Note in the task that `closeMenu` MUST be a stable reference; add a build step or manual check confirming no re-render loop.

### F-27 — No design for `storage/index.vue` disclosure of "what happens after redirect fails"
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** index.vue's flow: check `noAccess`; else redirect to `/storage/{principal_id}/`. What if `getPrincipalID()` returns null (malformed token)? The design doesn't specify the fallback for a *null* principal id. `[...path].vue` presumably handles this, but neither design nor tasks covers it.
- **Suggestion:** Add error-handling section entry: "index.vue with an authenticated-but-no-principal-id token renders the no-access state (or reroutes to login)." Pick one.

### F-28 — TypeScript: `Result<T>` narrowing with new optional field
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** Consumers already branch on `if (result.success)`. That narrows to the success branch. But `if (!result.success)` gives `{ error: string; forbidden?: boolean }`. Existing consumers that build `{ success: false, error: e }` are fine. But **some code may be doing `Object.keys(result)` or destructuring in ways that break with an extra optional field** — the type change is described as "backward compatible" but there is no exhaustive list of consumers to verify.
- **Suggestion:** Add a "Consumers of `Result<T>`" subsection listing every file that defines or consumes `Result<T>` so an implementer can run a full regression pass instead of trusting the "backward compatible" claim.

### F-29 — Design §5.1 `decodeToken` hoisted "for module scope" but the composable also returns it
- **Category:** Design Gap
- **Severity:** Low
- **Finding:** Hoisting `decodeToken` to module scope is fine, but design does not clarify whether the returned `decodeToken` bind remains identical (same function reference) and what its behavior on error is. If `decodeToken` is exported from a different file, hoisting changes module init ordering.
- **Suggestion:** Explain: "`decodeToken` is a pure function hoisted to module scope; both the module-level `emailVerified` computed and the returned `decodeToken` reference the same function."

### F-30 — Design has no rollback / disable strategy
- **Category:** Design Gap (Risk)
- **Severity:** Low
- **Finding:** If the logout Bearer header turns out to break the gateway (F-17), there's no flag to disable it. If cross-tab sync causes an unexpected issue in production, no kill-switch.
- **Suggestion:** Either add a small feature-flag (or state no feature flags in constraints with justification), or state that a rollback is a redeploy.

---

## 4. RISK AREAS

### F-31 — Cross-tab logout "wins" might race with relogin
- **Category:** Risk
- **Severity:** Medium
- **Finding:** If Tab B calls `localStorage.removeItem('id_token')` (logout) and Tab A's `storage` listener nulls the in-memory token, Tab A is instantly unauthenticated. But if Tab A is mid-form, mid-checkout, or mid-upload, the user gets an abrupt logout with no graceful UX. Also, if Tab B is *another user* logging in (setItem), Tab A silently becomes them. There is no design guard against "same-origin multi-user" or "session hijack via storage event."
- **Suggestion:** Document the threat model and behavior. If it's "single-user per browser profile," state it. If sensitive, consider binding token to a session-id stored separately.

### F-32 — `localStorage` (not `sessionStorage`) is the cross-tab store; but the spec assumes single-tab logic everywhere else
- **Category:** Risk
- **Severity:** Medium
- **Finding:** The whole app is implicitly single-session-per-origin, but the entire feature is *about* multi-tab. If a user opens the app in two tabs and the identity differs (unlikely per assumption), or if a shared machine has multiple users, cross-tab events leak auth state across users. Assumption §7 does not state "single user per origin."
- **Suggestion:** Add explicit assumption: "single user per browser origin; concurrent-user multi-tab is out of scope."

### F-33 — 403 hidden as "no access" masks server bugs
- **Category:** Risk
- **Severity:** Medium
- **Finding:** Every Storage 403 becomes a UX message. If the Storage service ever emits 403 for a legitimate bug (rate-limit disguised as 403, expired storage token with wrong code), the website hides it. Combined with F-05 (no observability), you can't distinguish.
- **Suggestion:** Only convert **`FORBIDDEN`** (per the body `code`) to "no access" — the brief actually explicitly says "prefer status, do not parse strings" but that applies to *dispatch*, not observability. Add a lightweight log/telemetry for `forbidden: true` so operators can see it. Or add a note in Error Handling: "If the service's 403 is ever repurposed, this conversion must be revisited."

### F-34 — Gateway pathRule for `/auth/logout` may strip headers based on method
- **Category:** Risk
- **Severity:** High
- **Finding:** Rests on F-17. Some gateways have per-method or per-path configs; `GET /auth/logout` may be treated as "public" and have headers stripped. The design §6 says "the gateway already forwards headers"; this is asserted, not verified, and the whole US2 fix silently no-ops if wrong.
- **Suggestion:** Add a **blocking task** to verify gateway forwarding before Task 7's VERIFY step. Escalate to owner if it doesn't forward — that would require a gateway change (which the spec currently says is out of scope).

### F-35 — `refresh-token` endpoint uses `fetchAPI` and is untested for cross-tab
- **Category:** Risk
- **Severity:** Medium
- **Finding:** If two tabs both fire a refresh at the same time, one may invalidate the other's refresh token. Cross-tab sync via `storage` events could fire during a refresh in the other tab. Not addressed by any AC.
- **Suggestion:** Add an edge case: "Concurrent refresh from two tabs — do we detect/handle or accept one 401?" Currently not stated; behavior unknown.

### F-36 — `email-verification-required.vue` watcher fires on every token change
- **Category:** Risk
- **Severity:** Low
- **Finding:** `watch(authController.emailVerified, ...)` triggers on every token change (any `storage` event on `id_token`), not just verify. If another tab refreshes the token (unverified → unverified), the watcher fires with `false` (noop) — harmless, but if it fires repeatedly during a token rotation, unnecessary re-renders. Also, if the token updates to a *different user* via F-31 hijack, the redirect logic silently routes them to `/`.
- **Suggestion:** Document the flood behavior and accept, or add `deep: false` explicitly (default), plus consider a check that the principal id is unchanged before redirecting.

### F-37 — Re-auth modal interaction with reactive token
- **Category:** Risk
- **Severity:** Medium
- **Finding:** The "re-authenticating modal" is listed as an unaffected existing flow (NFR-02), but with the token now reactive, modal behavior that opens on token change (if any) could now trigger from `storage` events in other tabs. Not analyzed.
- **Suggestion:** Add a manual check: "Open two tabs; trigger token refresh in Tab B; confirm Tab A's re-auth modal does not spuriously trigger / does reopen as designed."

---

## 5. IMPLEMENTABILITY (AI Agent Readiness)

### F-38 — Tasks lack `FILES`, `EDGE CASES`, and `VERIFY` sub-fields
- **Category:** Implementability
- **Severity:** High
- **Finding:** Tasks have `RED`, `GREEN`, `VERIFY`, and `References`. They lack:
  - Explicit `FILES` list (they're embedded in GREEN prose).
  - Explicit `EDGE CASES` field (edge cases are in requirements but not per-task).
  - `RED` command (the "RED" is prose, not a command). An agent that runs `npm run build` in the RED state will *succeed* (types not changed yet), so RED doesn't actually fail.
- **Suggestion:** Standardize each task to: `ID`, `FILES`, `EDGE CASES (EC-XX refs)`, `RED COMMAND` (must fail with clear error), `GREEN COMMAND` (must pass), `VERIFY COMMAND`. Without a failing RED, agents can shortcut.

### F-39 — RED steps in Tasks 1–10 often have no *failing* command
- **Category:** Implementability
- **Severity:** High
- **Finding:** Task 1's RED says "there is no typed way..." — but there's no failing test. Task 5's RED says "the nav renders Storage to everyone" — no failing test asserts it. In an AI-agent/task-driven flow, a RED that isn't executable cannot be verified. Manual checks are stated but they're after GREEN, not RED.
- **Suggestion:** Each task should have an assertion that *fails before* the change (a failing snapshot test, a failing typecheck assertion, or a manual "this reproduces the bug" step *before* editing). E.g., Task 7: "Click logout now, verify in Network that no `Authorization` header appears (reproduces bug)."

### F-40 — Tasks are grouped in **one phase per user story**, but no `Setup` / `Foundational` / `Polish` phases
- **Category:** Implementability
- **Severity:** Medium
- **Finding:** Review category 5 expects `Setup / Foundational / User Stories / Polish` phases. Tasks here go straight into US1. There's no "foundational" phase covering Task 1 (`Result<T>` change) as a shared dependency of US1-only (it is or isn't foundational to any other story?). No "Polish" phase (cleanup, doc updates, removal of dead code from the redirect restructure).
- **Suggestion:** Restructure to:
  - **Phase 0 – Setup / Foundation**: Task 1 (`Result<T>`), Task 2 (`getEntitlements`/`canUseStorage`), Task 8 (`ref` token).
  - **Phase 1 – US1**: Tasks 3–6.
  - **Phase 2 – US2**: Task 7.
  - **Phase 3 – US3**: Tasks 9–10.
  - **Phase 4 – Polish**: Dead-code cleanup in `storage/index.vue` (removed setup redirect), docs updates (REQ-18 asks for `canUseStorage` documentation — where?), traceability matrix.

### F-41 — No `[P]` parallelism markers, no `[US1]/[US2]/[US3]` labels
- **Category:** Implementability
- **Severity:** Medium
- **Finding:** Tasks do not carry `[P]` (parallelizable) markers or user-story labels. Task 7 (US2) is independent of Tasks 2–6 (US1) and could run in parallel. Task 8 (US3) is independent of US1 nav work but shares `useAuthController.ts` with Task 2 — conflicts, so `[P]` requires care. Nothing in the spec conveys this.
- **Suggestion:** Add `[US1]`, `[US2]`, `[US3]`, `[P]` markers and note file-conflict constraints (Tasks 2, 7, 8, 9 all edit `useAuthController.ts` — cannot run in parallel).

### F-42 — No checkpoints after user-story phases
- **Category:** Implementability
- **Severity:** Medium
- **Finding:** There are no "checkpoint" descriptions between phases (e.g., "Phase 1 complete: entitled users see Storage, non-entitled don't; new nav behavior manually verified; `npm run build` green."). This prevents an agent from stopping to validate mid-flow.
- **Suggestion:** Add a checkpoint block at the end of each user-story phase summarizing what SC it satisfies.

### F-43 — Decision traceability is present but incomplete
- **Category:** Implementability
- **Severity:** Medium
- **Finding:** D1–D11 cite REQ/AC — good. But consequences sections often omit the *specific file/consumer* impact and can't be traced to a Task to verify. Example: D4 says "the File Viewer's existing error UI displays the same no-access message for a 403 metadata call (no structural change needed there)" — this is a *claim* not a *task*. Nothing verifies the File Viewer's behavior.
- **Suggestion:** Add a traceability matrix (F-02) that ties each decision consequence to a Task or manual check.

### F-44 — Task 6 covers REQ-04 but no task verifies "no API call fires"
- **Category:** Implementability
- **Severity:** High
- **Finding:** AC-04 requires **no** storage API call on non-entitled nav. Task 6's VERIFY says "Network tab shows **no** `/storage/*` request" — good, but it's a manual verify. For agent implementability, this needs an assertion (e.g., a stubbed fetch + a Cypress route spy). Since the constraints forbid new test infra, at least a **written manual step-by-step** is needed — "open DevTools Network, filter `/storage`, hard-reload the URL, confirm request count is zero." It's currently vague.
- **Suggestion:** Expand Task 6 VERIFY into a numbered manual checklist with exact steps to prove zero requests.

### F-45 — Task 8's "hoist `decodeToken` to module scope" changes module-eval ordering without an explicit dependency check
- **Category:** Implementability
- **Severity:** Medium
- **Finding:** If `decodeToken` imports from another module (or is exported from another file) and its hoisting changes import evaluation order relative to `localStorage` access at module scope, you can get an init error only visible in production bundling. The task notes it but doesn't specify a smoke test.
- **Suggestion:** Add "Verify in the dev server console that module import logs no errors after hoisting; `npm run build` passes; navigate to `/` as unauthenticated, then authenticated — no runtime error."

### F-46 — Task 9's VERIFY relies on manually setting `localStorage` in DevTools; no automated signal
- **Category:** Implementability
- **Severity:** Low
- **Finding:** The manual check is reasonable for a no-new-infra constraint, but the agent cannot self-verify. If an agent produces the code, it cannot run the manual check — it will declare VERIFY passed by `npm run build` alone (which does not catch the listener logic).
- **Suggestion:** At minimum, add a small in-dev verification hook or a `console.debug`-gated path so the agent (running `npm run dev`) can observe it. Or explicitly mark the verification as "human-only, cannot be run headless" so the operator knows.

### F-47 — No numbered identifiers on non-functional requirements for traceability
- **Category:** Implementability
- **Severity:** Low
- **Finding:** NFRs are numbered (NFR-01…07) — good. But they don't trace to tasks. NFR-03 (SSR hydration) is only implicitly verified by Task 5's manual check. NFR-04 (UX-only) isn't verified by any task.

### F-48 — No task for updating docs mentioned by REQ-17/REQ-18/REQ-19
- **Category:** Implementability
- **Severity:** Medium
- **Finding:** REQ-17 says "this spec MUST document (in design.md) the two frozen contracts" — done in design §6 — but there's no task or verification step confirming it. REQ-18 says `canUseStorage()` "MUST be documented as the single source of truth" — where? Not in a task. REQ-19 (staleness) — documented in design, not verified.
- **Suggestion:** Add a "Polish / Documentation" task to verify doc-level requirements are met (or state that doc obligations are satisfied by this spec existing).

---

## Summary of top severities

| Severity | Count | Highlights |
|---|---|---|
| **High** | 9 | F-01, F-11, F-12, F-17, F-34 (gateway risks silently no-op — this is *the* risk), F-38, F-39, F-44 |
| **Medium** | 22 | Many side-effects (F-13, F-31, F-32, F-33, F-35, F