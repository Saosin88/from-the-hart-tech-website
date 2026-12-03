# Design: Entitlements & Session Sync (Website)

> Traces to `requirements.md`. Every decision cites the AC/REQ it addresses. The owner's decisions D1–D8 are reflected verbatim with their rationale; supporting sub-decisions (D9–D11) materialise the Open Questions from `requirements.md` §13.

## 1. Architecture Overview

All three stories are client-side, website-only changes. No backend service, no API Gateway, no route path rules are touched.

```
Browser (single tab)                         Browser (two tabs — US3)
┌─────────────────────────────┐              ┌───────────────┐   storage event   ┌───────────────┐
│ Nav (default.vue)           │              │  Tab A (stale)│ ◄───────────────► │  Tab B (verify)│
│  isClientReady &&           │              │  idToken ref  │                   │  setIdToken()  │
│  canUseStorage() → Storage  │              └──────┬────────┘                   │  → localStorage['id_token']
└─────────────────────────────┘                     │ emailVerified flips true   └───────────────┘
│                                                  │ watch → navigateTo('/')
│ canUseStorage() =                               ▼
│ getEntitlements().includes("storage")      /auth/email-verification-required
│
▼
Storage pages (index.vue / [...path].vue)
  canUseStorage()?
    ├─ false → StorageNoAccess (no API call)            [UX only — never a security boundary]
    └─ true  → useStorageAPI → Storage service
                  │ 403 (FORBIDDEN) → { success:false, forbidden:true, error: "no access" }
                  └─ else → normal browse

Logout (default.vue handleLogout → useAuthController.logout)
  token = getIdToken()   ← capture BEFORE clearing
  clearIdToken()
  api.logout(token)  →  GET /auth/logout  Authorization: Bearer <id_token> (best-effort)
```

**Key properties:**

| Property | How achieved | Traces |
|----------|-------------|--------|
| Entitlements are UX-only | `canUseStorage()` hides nav + renders no-access; Storage service still gates | REQ-04/05, NFR-04 |
| SSR-safe nav | client-ready flag (false on server + initial hydration, true post-mount) | REQ-03, NFR-03, AC-03 |
| 403 as "no access" | `response.status === 403` → typed `forbidden` signal | REQ-06/07/08, AC-05 |
| Logout carries Bearer | token captured before clear; header added best-effort | REQ-09/10, AC-07/08 |
| Cross-tab sync | `window` `storage` event mutates a reactive `idToken` ref | REQ-12–16, AC-10–12 |

## 2. Technology Stack

| Layer | Technology | Rationale |
|-------|-----------|-----------|
| Framework | Nuxt 3 + Vue 3 `<script setup lang="ts">` | Existing, unchanged |
| Styling | Tailwind + Nuxt UI v4 | Existing; the no-access state reuses `UIcon`/`UCard` conventions |
| Token decode | `jwt-decode` v4 | Existing; `getEntitlements()` reuses the same decode path as `isEmailVerified()` |
| Cross-tab sync | native `window` `storage` event | Zero dependencies; industry-standard for cross-tab `localStorage` sync |
| Reactivity | Vue `ref`/`computed`/`watch` | Existing; makes the in-memory token a reactive source |
| State | `localStorage['id_token']` + in-memory `ref` | Existing store, made reactive |
| Verification | `npm run build` + manual checks; Cypress only if existing specs cover a flow | Brief §3/§6; no new test infra |

**No new npm dependencies.** `jwt-decode` covers decoding; `storage` is built-in (no `BroadcastChannel`, no polling).

## 3. Architecture Decisions

> No root ADR files are created — no architecture-significant decision here. All decisions are recorded below.

### D1 — Read entitlements client-side via `getEntitlements()` / `canUseStorage()`

- **Context:** The frozen Auth JWT contract carries a top-level `entitlements: string[]` claim (absent when empty; free-form values; each domain enforces the exact string it expects). The website already decodes the token client-side with `jwtDecode`. Addresses REQ-01/02, AC-01/02.
- **Decision:** Add `getEntitlements(): string[]` (decode the cached token; absent/non-array → `[]`) and `canUseStorage(): boolean` = `getEntitlements().includes("storage")` (exact, case-sensitive match).
- **Rationale:** Matches the frozen contract's "absent == empty" rule and the Storage service's exact-match predicate. A typo or near-miss (`"storagex"`) is inert, safe by construction.
- **Consequences:** `canUseStorage()` becomes the single source of truth for Storage UI gating (REQ-18). No backend round-trip — entitlements are read from whatever the current token carries, so an entitlement change propagates on the next token refresh (≤ 1 hour, accepted — REQ-19).

### D2 — Nav gating behind a client-ready flag (SSR-safe)

- **Context:** The token is client-only (`localStorage`), so `canUseStorage()` is only truthy after hydration. A naive `v-if` on a value that is false during SSR but true at client hydration would produce a hydration mismatch. Addresses REQ-03, NFR-03, AC-03.
- **Options considered:**
  1. `v-if="import.meta.client && canUseStorage()"` — **rejected**: `import.meta.client` is `false` during SSR but `true` the instant the client hydrates, so the condition differs between the two renders → hydration mismatch.
  2. **`onMounted`-set client-ready `ref` + a `computed` nav items list (chosen).**
- **Decision:** Add `const isClientReady = ref(false)`, set `isClientReady.value = true` in the existing `onMounted`. Convert the static `items` ref to a `computed` that appends the Storage item only when `isClientReady.value && authController.canUseStorage()`.
- **Rationale:** `isClientReady` is `false` during both SSR and the client's initial render, so the markup agrees (no mismatch). It flips only after hydration, which is exactly when `canUseStorage()` can be truthfully evaluated. The nav is shared by desktop and mobile menus, so both are gated automatically. Because `canUseStorage()` reads the reactive token ref, the nav also corrects itself if the token changes later in the session (e.g. a refresh drops the entitlement).
- **Consequences:** A tiny, one-frame appearance of the Storage item for entitled Principals post-mount (acceptable — the existing `isAuthenticated` buttons already follow this exact pattern). Anonymous visitors no longer see Storage, which is correct (no token → no entitlements).

### D3 — Page-level no-access guard; the Route Guard stays authentication-only

- **Context:** The Storage service is the authoritative gate. The website's checks are UX only. The global Route Guard (`auth.global.ts`) is deliberately single-purpose (authentication). Addresses REQ-04/05, AC-04/06.
- **Decision:** Storage pages check `canUseStorage()` themselves and render a shared no-access state when false; `auth.global.ts` is not modified. A small shared `StorageNoAccess.vue` component renders the "You don't have access to storage" state so the copy lives in one place.
- **Rationale:** Entitlement checking is a *page-level* concern (like the storage browser's own auth redirect), not a global routing concern. Keeping the Route Guard authentication-only preserves its single responsibility and avoids entangling every future protected route with Storage-specific logic.
- **Consequences:** `storage/index.vue`'s existing setup-time `navigateTo` is restructured to an `onMounted` + `noAccess` flag (see D11) so the no-access state can render before any redirect. `[...path].vue` skips `loadFilesAndFolders()` when `noAccess` is true (no 403 request is ever fired for a non-entitled Principal).

### D4 — 403 detected by HTTP status → typed "no access" result

- **Context:** The frozen Storage 403 envelope is `{ "error": { "code": "FORBIDDEN", "message": "Forbidden", "details": null } }`. The website currently surfaces the generic `errorData.error?.message` ("Forbidden"). Addresses REQ-06/07/08, AC-05, OQ-01.
- **Options considered:**
  1. Parse `error.code === "FORBIDDEN"` — rejected (string/body parsing; fragile).
  2. Sentinel error string (`error === "You don't have access to storage."`) — rejected (the brief says "do not parse strings").
  3. **Typed signal (chosen):** add `forbidden?: boolean` to the shared `Result<T>` failure variant; `useStorageAPI` checks `response.status === 403` and returns `{ success: false, forbidden: true, error: <no-access message> }`.
- **Decision:** Option 3. `useStorageAPI.fetchAPI` adds a `403` branch *before* the generic `!response.ok` branch, keyed on `response.status === 403` (never the body). `useStorageController.getFileMetadata` propagates `forbidden` through its access-refresh-failed path (currently drops it).
- **Rationale:** HTTP status is the simplest, most reliable signal (the brief's own guidance). A typed flag is backward compatible (optional field), keeps the discriminated union intact, and lets pages branch on `result.forbidden` without string matching.
- **Consequences:** `common.ts` gains one optional field (no other consumer breaks). Storage pages render the no-access state when `forbidden` is true; the File Viewer's existing error UI displays the same no-access message for a 403 metadata call (no structural change needed there).

### D5 — Logout captures the token, then attaches Bearer best-effort

- **Context:** `invalidateUserTokens()` in the Auth service is un-commented but dormant because the website sends no token on logout. `useAuthController.logout()` currently clears the token *before* calling `api.logout()`. `fetchAPI` attaches no Authorization header by design (credential-based calls must stay token-less). Addresses REQ-09/10/11, AC-07/08/09.
- **Decision:** `useAuthController.logout()` captures `const token = getIdToken()` **before** `clearIdToken()`, then calls `api.logout(token)`. `useAuthAPI.logout(idToken?: string | null)` attaches `Authorization: Bearer <idToken>` only when a token is present. `fetchAPI` itself is unchanged.
- **Rationale:** Capturing at the controller avoids a circular dependency (`useAuthAPI` must not depend on `useAuthController`, which already depends on `useAuthAPI`). Keeping the header best-effort preserves graceful logout (no token → no header → server still clears the cookie). `fetchAPI` stays token-less so login/register/reset/forgot/refresh are untouched.
- **Consequences:** The `Authorization` header on `GET /auth/logout` is forwarded by the gateway (per the Auth spec's contract obligation) and read by `invalidateUserTokens()`. The `credentials` behavior of logout is deliberately unchanged — cookie clearing already works today and is out of scope. `useAuthAPI.logout` is always called from `useAuthController`; any future direct caller must supply the token. `fetchAPI` merges `options.headers` into the request verbatim — when `idToken` is falsy, the `Authorization` key is simply absent (no `Authorization: undefined` is emitted).

### D6 — Cross-tab sync via the window `storage` event

- **Context:** The root of the bug: `getIdToken()` caches the token in a module-level `let` and never refreshes it, so a tab that verified email in another tab keeps its stale (pre-verification) token. `verify-email.vue` in the verifying tab calls `setIdToken(newToken)` which updates *that tab's* memory + shared `localStorage`. There is currently no `storage` listener anywhere. Addresses REQ-13/14, AC-10.
- **Decision:** On the client only, register `window.addEventListener('storage', …)`; when `event.key === 'id_token'`, set the in-memory token to `event.newValue` (string → update; `null` → clear). The handler never writes `localStorage` itself.
- **Rationale:** The `storage` event is the industry-standard, zero-dependency mechanism for cross-tab `localStorage` sync. It fires **only in other tabs**, so the writing tab never double-handles. `BroadcastChannel` and polling are unnecessary complexity.
- **Consequences:** Every consumer that reads the token via `getIdToken()` (Route Guard, Storage, Identity, nav) immediately benefits on the next read; combined with D7, the verification gate reacts without a manual reload.

### D7 — Reactive `idToken` + `emailVerified`; page auto-redirects

- **Context:** Updating a plain `let` isn't reactive, so the stuck page can't observe the change. The brief recommends "a reactive `isEmailVerified()` source … and have the page auto-redirect to `/` when it flips to verified." Addresses REQ-12/15/16, AC-11/12, OQ-02.
- **Decision:** Convert the module-level `let idToken` to `ref<string | null>(null)` and hydrate it eagerly once on the client (`if (import.meta.client) idToken.value = localStorage.getItem('id_token')`). Add a module-level `const emailVerified = computed(...)` that decodes the current token and returns `email_verified === true`. `isEmailVerified()` becomes an imperative alias returning `emailVerified.value` so the Route Guard's call site is unchanged. `email-verification-required.vue` adds `watch(authController.emailVerified, v => { if (v) navigateTo('/') }, { immediate: true })`.
- **Rationale:** Eager hydration keeps the `computed` getter pure (it never mutates a reactive dependency inside itself — an anti-pattern that would arise if `getIdToken()`'s lazy load ran inside the getter). A single `emailVerified` computed is the one reactive source of truth; `isEmailVerified()` delegates to it so `auth.global.ts` needs zero changes. A `computed` (rather than a manually-synced `ref`) is chosen because `emailVerified` can never drift from `idToken` — there is exactly one writer (`idToken`) and one derivation, with no `setIdToken`/`clearIdToken`/listener call sites to forget.
- **Consequences:** The lazy `localStorage` read in `getIdToken()` becomes an eager module-scope read on the client — an internal timing change with identical observable behavior (the token is always available client-side). The `immediate: true` watcher also handles the "already verified when mounted" case (EC-17).

### D8 — Narrow, single-registration listener (HMR-safe)

- **Context:** The listener must be scoped to `id_token` and must not double-register under HMR/dev re-evaluation. Addresses REQ-14, NFR-07, EC-16.
- **Decision:** Register at module scope behind `import.meta.client`, guarded by a **namespaced** window-level marker (`window.__fth__ = window.__fth__ || {}; window.__fth__.idTokenStorageSync = true`) so a module re-evaluation (HMR) does not attach a second listener. No explicit teardown — the SPA's lifetime is the app's lifetime, so a module-level listener registered once is correct.
- **Rationale:** A module-level boolean would reset on HMR (each re-evaluation gets fresh module state), leaving the old listener attached. A `window`-level marker survives HMR because `window` persists across module reloads.
- **Consequences:** One listener for the app's lifetime; it ignores any key other than `id_token` and never writes to `localStorage`.

### D9 — Shared `StorageNoAccess.vue` component

- **Context:** Both storage pages need the same "no access" state, and DRY matters in a small codebase. Addresses REQ-04, AC-04/05.
- **Decision:** A single `app/components/storage/NoAccess.vue` (auto-imported) rendering a lock icon, the heading "You don't have access to storage", and a short explanatory line. Both pages render it; the File Viewer keeps its existing error UI (the no-access message flows through `error`).
- **Rationale:** One source of truth for copy and markup; consistent with the existing `app/components/storage/*` structure.

### D10 — `Result<T>` gains `forbidden?: boolean` (backward compatible)

- **Context:** The no-access signal must flow through `Result<T>` without breaking Auth/Identity consumers. Addresses REQ-07, OQ-01.
- **Decision:** `app/types/common.ts` failure variant becomes `{ success: false; error: string; forbidden?: boolean }`. Existing constructions without `forbidden` remain valid; existing consumers ignore the new field.
- **Rationale:** Minimal, type-safe, no string matching; the discriminated union (`success` discriminator) is unchanged.

### D11 — Restructure `storage/index.vue` to render the no-access state

- **Context:** `storage/index.vue` currently redirects in `setup` (server + client), which is incompatible with rendering a no-access state. Addresses REQ-04, OQ-03.
- **Decision:** Move the principal-ID redirect into `onMounted`; add a `noAccess` ref set when `!canUseStorage()`. The template renders `StorageNoAccess` when `noAccess`, otherwise the redirect runs.
- **Rationale:** Aligns `index.vue` with `[...path].vue` (which already redirects in `onMounted`). The setup-time redirect removal also drops a server-side `navigateTo`, making the page's SSR output a stable empty shell. No SEO impact — `/storage/**` is already `robots: false`.
- **Consequences:** A minor, deliberate change to `index.vue`'s SSR behavior (server now renders an empty shell instead of a redirect); the client Route Guard still handles unauthenticated access identically.

## 4. Data Model

### `Result<T>` (modified — `app/types/common.ts`)

```typescript
export type Result<T> =
  | { success: true; data: T }
  | { success: false; error: string; forbidden?: boolean }   // NEW optional flag
```

- `forbidden` is only set by `useStorageAPI` when `response.status === 403`; all other failure paths leave it absent.
- Backward compatible: Auth/Identity `Result` consumers are unaffected; the `success` discriminator is unchanged.

### In-memory token cache (modified — `app/composables/useAuthController.ts`)

```typescript
// was: let idToken: string | null = null
const idToken = ref<string | null>(null)
const tokenRefreshLoading = ref(false)

// Eager client-side hydration (was: lazy read inside getIdToken)
if (import.meta.client) {
  idToken.value = localStorage.getItem('id_token')
}

// Reactive source of truth for verification state
const emailVerified = computed(() => {
  const token = idToken.value
  if (!token) return false
  const decoded = decodeToken(token)
  return decoded?.email_verified === true
})
```

- `getIdToken()` returns `idToken.value`; `setIdToken()` sets `idToken.value` + `localStorage.setItem('id_token', token)`; `clearIdToken()` does `localStorage.removeItem('id_token')` + `idToken.value = null`.
- `decodeToken()` is hoisted to module scope (it is pure) so the module-level `emailVerified` computed can use it; the composable still returns `decodeToken` for existing callers.

## 5. Interface Design

### 5.1 `useAuthController` (extended)

```typescript
// NEW
function getEntitlements(): string[] {
  const token = getIdToken()
  if (!token) return []
  const decoded = decodeToken(token)
  if (!decoded) return []
  return Array.isArray(decoded.entitlements) ? decoded.entitlements : []
}

function canUseStorage(): boolean {
  return getEntitlements().includes('storage')
}

// NEW reactive state (returned alongside the existing imperative isEmailVerified)
const emailVerified = computed<boolean>(/* decode idToken.value → email_verified === true */)

function isEmailVerified(): boolean {   // signature unchanged (Route Guard depends on it)
  return emailVerified.value
}

// CHANGED logout: capture token BEFORE clearing
async function logout() {
  const token = getIdToken()
  clearIdToken()
  await api.logout(token)
}
```

Returned object gains: `getEntitlements`, `canUseStorage`, `emailVerified`. Existing members (`getIdToken`, `hasIdToken`, `setIdToken`, `clearIdToken`, `isEmailVerified`, `decodeToken`, `isIdTokenValid`, `getPrincipalEmail`, `getPrincipalID`, `getActingIdentity`, `register`, `login`, `verifyEmail`, `refreshToken`, `logout`) keep their names/signatures.

### 5.2 `useAuthAPI` (one method changed)

```typescript
// CHANGED — accepts an optional token and attaches the header best-effort
async function logout(idToken?: string | null): Promise<AuthResult<LogoutResponse>> {
  return fetchAPI<LogoutResponse>('auth/logout', {
    headers: {
      ...(idToken && { Authorization: `Bearer ${idToken}` }),
    },
  })
}
```

`fetchAPI` and every other method are untouched (credential-based calls remain token-less).

### 5.3 `useStorageAPI` (403 branch)

```typescript
if (response.status === 403) {
  return { success: false, error: 'You don\'t have access to storage.', forbidden: true }
}
if (!response.ok) {
  // ... existing generic error handling unchanged
}
```

### 5.4 `useStorageController` (propagate `forbidden`)

```typescript
async function getFileMetadata(path: string): Promise<Result<FileMetadata>> {
  if (!areStorageTokensValid()) {
    const accessResult = await getStorageAccess()
    if (!accessResult.success) {
      return { success: false, error: accessResult.error, forbidden: accessResult.forbidden }  // NEW
    }
  }
  return api.getFileMetadata(path)
}
```

### 5.5 `app/layouts/default.vue` (nav gating)

```typescript
const isClientReady = ref(false)

onMounted(() => {
  isClientReady.value = true
  updateAuthStatus()
})

const items = computed(() => {
  const base = [
    { label: 'Home', icon: 'lucide:home', to: '/', onSelect: closeMenu },
    { label: 'About', icon: 'lucide:person-standing', to: '/about', onSelect: closeMenu },
    { label: 'Blog', icon: 'lucide:book-open', to: '/blog', onSelect: closeMenu },
    { label: 'Projects', icon: 'lucide:codepen', to: '/projects', onSelect: closeMenu },
    { label: 'Profile', icon: 'lucide:user', to: '/identity', onSelect: closeMenu },
  ]
  if (isClientReady.value && authController.canUseStorage()) {
    base.push({ label: 'Storage', icon: 'lucide:hard-drive', to: '/storage', onSelect: closeMenu })
  }
  return [base]   // preserve the existing one-group items shape
})
```

### 5.6 Storage pages (no-access state)

- **New** `app/components/storage/NoAccess.vue` — lock icon + "You don't have access to storage" heading + one explanatory line.
- **`app/pages/storage/index.vue`** — `noAccess` ref; `onMounted` sets `noAccess = true` and returns when `!canUseStorage()`, else performs the existing principal-ID redirect; template renders `StorageNoAccess` when `noAccess`.
- **`app/pages/storage/[...path].vue`** — add `noAccess` ref; in `onMounted`, when `!canUseStorage()` set `noAccess = true` and return before `loadFilesAndFolders()`; in `loadFilesAndFolders()`, when `result.forbidden` set `noAccess = true` (instead of `error`); template renders `StorageNoAccess` when `noAccess`, hiding the browser/list otherwise.

### 5.7 `app/pages/auth/email-verification-required.vue` (reactive redirect)

```typescript
const authController = useAuthController()

watch(authController.emailVerified, (verified) => {
  if (verified) navigateTo('/', { replace: true })
}, { immediate: true })
```

No other change to the page (the resend flow is preserved).

## 6. Contract Obligations (consumed, not modified)

- **Auth access-control spec (frozen):** top-level `entitlements: string[]` claim, absent == empty, free-form values; the exact literal `"storage"`. `admin` is acting-identity-scoped and irrelevant here.
- **Storage entitlement-gate spec (frozen):** protected endpoints return `403` with `{ "error": { "code": "FORBIDDEN", "message": "Forbidden", "details": null } }`. The website keys on **HTTP status 403**, not the body.
- **Architecture doc (identity-and-access.md):** JWT contract §"Custom Claims" — `entitlements` is `string[]` (optional), "consumers MUST treat a missing claim exactly like `[]`".

These are external dependencies; this spec does not alter any of them. No gateway pathRule changes are needed (`/auth/logout` already forwards headers; Storage already requires `validateAccessToken: true`).

- **Every Storage `403` means FORBIDDEN/no-entitlement.** The Storage spec gives protected endpoints a single, stable 403 (`FORBIDDEN`) with a terse `"Forbidden"` body. `useStorageAPI`'s status-based conversion therefore treats every 403 as "no access". If the Storage service ever repurposes 403 for a distinct cause, this conversion must be revisited.
- **`email_verified` is a boolean** in Firebase ID tokens; the website reads it strictly (`=== true`).

## 7. Security Considerations

- **UX only, never a security boundary:** hiding the nav item and rendering a no-access state are cosmetic. A determined client can still call the Storage API directly; the Storage service's 403 gate remains authoritative (NFR-04).
- **Token hygiene:** the `storage` listener copies `event.newValue` into memory only; it never logs or transmits the token. No new token logging is introduced.
- **CORS:** adding `Authorization` to logout triggers the same preflight already exercised by `resend-verification` and all Storage/Identity calls; the gateway's CORS config already allows it.
- **Logout remains best-effort:** a missing/invalid token never blocks logout; cookie clearing and local-token clearing are unchanged.
- **Fail closed (UX):** a missing/non-array `entitlements` claim yields `[]` → Storage hidden, matching the frozen contract's "absent == empty".

## 8. SSR / Hydration Handling

This is the one subtle correctness area for US1 (and is called out explicitly by the brief).

- **The problem:** `canUseStorage()` depends on `localStorage`, which does not exist during SSR and is only truthfully readable after hydration. Any `v-if` whose condition is `false` on the server but `true` at client hydration is a hydration mismatch.
- **The rule used:** a client-ready `ref` starts `false` on **both** the server render and the client's initial render; it flips to `true` only inside `onMounted` (post-hydration). Both renders therefore agree on `false`; the real decision happens after mount.
- **Why `import.meta.client` alone is wrong:** it is `false` during SSR but `true` the moment the client bundle hydrates — i.e. the condition differs between the two renders, which is precisely the mismatch this rule avoids.
- **Applied to:** the nav `items` computed (Storage item), matching the existing `isAuthenticated` pattern already in `default.vue`.
- **Design rule:** `canUseStorage()` MUST NOT be called from templates. Page state MUST flow through explicit `ref`s (`noAccess`) so SSR/hydration never evaluates entitlements. (This prevents a latent hydration trap if a future change renders the no-access state reactively.)
- **Storage pages:** `index.vue` and `[...path].vue` evaluate `canUseStorage()` in `onMounted` (client-only), so no SSR evaluation of entitlements occurs. `email-verification-required.vue`'s watcher is `false` on the server (no token), so it never redirects during SSR.

## 9. Error Handling

| Scenario | Signal | UX |
|----------|--------|----|
| No token / no `"storage"` entitlement | `canUseStorage()` false (client) | Nav hidden; storage pages render `StorageNoAccess`; no API call |
| Storage `403 FORBIDDEN` (mid-session entitlement loss) | `response.status === 403` → `{ success:false, forbidden:true, error: "You don't have access to storage." }` | Browser/File Viewer render the no-access message, not "Forbidden" |
| Other storage error (4xx/5xx/network) | `{ success:false, error }` (unchanged) | Existing red error UI (unchanged) |
| Logout with no token | no header | request succeeds, local token + cookie cleared |

- `storage/index.vue` with an authenticated token whose `getPrincipalID()` returns `null` (malformed/absent `user_id`) → redirect to `/auth/login` (consistent with existing behavior), not the no-access state.
- File Viewer mid-flight 403 → the existing error UI displays the no-access message (not the dedicated lock state). Accepted: the page-level gate prevents the common case; mid-flight entitlement loss is rare. Wrapping the File Viewer's error branch in `StorageNoAccess` is a possible later refinement.
- The verification-gate redirect uses `navigateTo('/', { replace: true })` so the back button does not land back on the gate and immediately re-redirect.

- The no-access message is user-facing only and does **not** reveal the required entitlement string beyond stating "storage" is the gated area (this is the website's own UX, distinct from the Storage service's terse `"Forbidden"`).
- No new error envelopes; the website's existing `Result`-based error handling is preserved.

## 10. Testing Strategy

### Verification approach (per brief §3/§6)

- **Primary:** `npm run build` must pass (TypeScript + Vue compilation catches type and template errors across all touched files).
- **Cypress:** existing specs are `cypress/e2e/blog-lists.cy.ts` and `cypress/e2e/responsive-nav-bar.cy.ts`. `responsive-nav-bar` asserts `/about`, `/blog`, `/projects` nav items — it does **not** assert the Storage or Profile items, so hiding Storage does not break it. No existing spec covers auth/logout/storage flows, so **no new Cypress suite is authored** and no Cypress verification is added for these flows.
- **Manual checks:** the RED/GREEN steps in tasks.md specify targeted manual observations for the flows Cypress does not cover (nav gating, no-access rendering, logout header, two-tab verification).

### Manual check matrix

| Flow | Observation |
|------|-------------|
| Nav gating | Anonymous / non-entitled: no Storage item; entitled: item appears post-hydration; no hydration-mismatch console warning |
| Direct navigation | Non-entitled Principal at `/storage/**` sees "You don't have access to storage"; Network tab shows no `/storage/*` request |
| 403 handling | (with a token that lost the entitlement mid-session) a list call surfaces the no-access state |
| Logout | Network tab shows `GET /auth/logout` with `Authorization: Bearer …`; local token + cookie cleared |
| Cross-tab | Tab A on verification gate; tab B verifies; tab A auto-redirects to `/` with no reload |

### Non-interference

`npm run build` passes; no new dependencies; the `auth.global.ts` diff is empty; login/register/verify/reset/forgot/refresh/re-auth modal flows are untouched.

## 11. Open Questions

Resolved (see `requirements.md` §13 for the full record): OQ-01 (`forbidden` flag), OQ-02 (eager `ref` hydration + `emailVerified` computed), OQ-03 (`storage/index.vue` restructure). No blocking ambiguities remain.
