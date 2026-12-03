# Tasks: Entitlements & Session Sync (Website)

> Each task references acceptance criteria from [requirements.md](./requirements.md) and design decisions from [design.md](./design.md). Tasks are ordered by dependency but independently executable. Every task follows **RED → GREEN → VERIFY**.
>
> **Verification is `npm run build` (primary) + targeted manual checks.** Cypress is used only where existing specs already cover a touched flow — the existing specs (`blog-lists.cy.ts`, `responsive-nav-bar.cy.ts`) do not cover auth/logout/storage, so no Cypress verification is added and no new Cypress suite is authored.
>
> **On RED:** the brief forbids new test infrastructure (no vitest/jest, no new Cypress suite), so RED is a prose statement of the currently-broken behavior plus a manual reproduction step run **before** editing — not an automated failing test. GREEN is the code change; VERIFY is `npm run build` plus the stated manual checks.
>
> **Parallelism:** tasks 2, 7, 8, 9 all edit `app/composables/useAuthController.ts` and MUST NOT run in parallel with each other. Tasks 1, 3, 4, 5, 6 (US1, outside `useAuthController`) are independent of US2/US3 and can be interleaved only where file conflicts are absent.

---

## Phase 1 — US1: Entitlement-aware Storage UX

### Task 1 [US1]: Add `forbidden?: boolean` to `Result<T>`

**References:** REQ-07, AC-05, D4, D10.

**RED (current broken state):** There is no typed way for the storage layer to distinguish a 403 "no access" outcome from any other error. `useStorageAPI` reports a 403 as `{ success: false, error: "Forbidden" }`, and the pages render it in the generic red error box. `app/types/common.ts` has only `{ success: false; error: string }`.

**GREEN:**
1. In `app/types/common.ts`, change the failure variant of `Result<T>` to:
   ```typescript
   | { success: false; error: string; forbidden?: boolean }
   ```
2. Leave the success variant and all other type definitions unchanged.

**VERIFY:** `npm run build` passes (the optional field is backward compatible — no existing construction breaks).

---

### Task 2 [US1]: Add `getEntitlements()` and `canUseStorage()` to `useAuthController`

**References:** REQ-01/02, AC-01/02, D1.

**RED:** `useAuthController` exposes no entitlement APIs; nothing in the codebase can answer "does this Principal hold `storage`?".

**GREEN:**
1. In `app/composables/useAuthController.ts`, add:
   ```typescript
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
   ```
2. Add both to the returned object. Do not change any existing member.

**VERIFY:** `npm run build` passes. Manual (browser console, dev server): with a token carrying `entitlements: ["storage"]`, `useAuthController().canUseStorage()` is `true`; with no token / no claim, it is `false`; with `["storagex"]` it is `false` (exact match).

---

### Task 3 [US1]: Detect 403 in `useStorageAPI`

**References:** REQ-06, AC-05, D4.

**RED:** `useStorageAPI.fetchAPI` has no 403 branch; a 403 returns `{ success: false, error: "Forbidden" }` via the generic `!response.ok` path.

**GREEN:**
1. In `app/composables/useStorageAPI.ts`, inside `fetchAPI`, add a `403` branch **before** the generic `!response.ok` branch:
   ```typescript
   if (response.status === 403) {
     return { success: false, error: 'You don\'t have access to storage.', forbidden: true }
   }
   ```
2. Do not change the success path or the other error paths.

**VERIFY:** `npm run build` passes. Manual (dev server + a token that lost `storage` mid-session): a list call returns the no-access result; the Network tab confirms the signal is keyed on HTTP 403, not the body.

---

### Task 4 [US1]: Propagate `forbidden` through `useStorageController`

**References:** REQ-08, AC-05, D4.

**RED:** `useStorageController.getFileMetadata()` drops the `forbidden` flag when its access-token-refresh call fails — it returns `{ success: false, error: accessResult.error }`, so a 403 during access refresh surfaces as a generic error.

**GREEN:**
1. In `app/composables/useStorageController.ts`, in `getFileMetadata`'s `!accessResult.success` branch, propagate the flag:
   ```typescript
   return { success: false, error: accessResult.error, forbidden: accessResult.forbidden }
   ```
2. Leave `getStorageAccess()` and `getFilesAndFolders()` as-is (they already pass results through).

**VERIFY:** `npm run build` passes.

---

### Task 5 [US1]: Gate the Storage nav item behind a client-ready flag

**References:** REQ-03, AC-03, D2.

**RED:** `app/layouts/default.vue` renders the "Storage" nav item to everyone (including Anonymous); there is no client-ready flag and `items` is a static `ref`.

**GREEN:**
1. Add `const isClientReady = ref(false)`.
2. Set `isClientReady.value = true` at the start of the existing `onMounted`.
3. Convert `items` from a static `ref` to a `computed` that builds the single nav group and appends the Storage item only when `isClientReady.value && authController.canUseStorage()` (per design §5.5). Preserve the existing one-group array shape and all existing `onSelect: closeMenu` handlers.

**VERIFY:** `npm run build` passes. Manual: as Anonymous/non-entitled Principal the Storage item is absent (desktop + mobile menus); as an entitled Principal it appears after hydration; no hydration-mismatch warning in the console.

---

### Task 6 [US1]: Render a no-access state on the Storage pages

**References:** REQ-04/05, AC-04, D3, D9, D11.

**RED:** A non-entitled Principal navigating directly to `/storage/**` fires list/file API calls that 403; `storage/index.vue` redirects in `setup` without any entitlement check; there is no shared no-access UI.

**GREEN:**
1. Create `app/components/storage/NoAccess.vue` (auto-imported): a decorative lock icon (`aria-hidden`), a real heading element with the text "You don't have access to storage", and one short explanatory line (design §5.6).
2. `app/pages/storage/index.vue`: add a `noAccess` ref; move the principal-ID redirect into `onMounted`; when `!authController.canUseStorage()`, set `noAccess.value = true` and return; otherwise perform the existing redirect. Render `StorageNoAccess` when `noAccess`.
3. `app/pages/storage/[...path].vue`: add a `noAccess` ref; at the top of `onMounted`, when `!authController.canUseStorage()`, set `noAccess.value = true` and return before `loadFilesAndFolders()`. In `loadFilesAndFolders()`, when `result.forbidden` is true, set `noAccess.value = true` (instead of `error.value`). Render `StorageNoAccess` when `noAccess`, and hide the existing browser/list otherwise.
4. Do **not** modify `app/middleware/auth.global.ts`.

**VERIFY:** `npm run build` passes. Manual no-API-call checklist (proves AC-04's zero-request clause):
1. Sign in as a non-entitled Principal.
2. Open DevTools → Network, filter `storage`, clear the log.
3. Navigate directly to `/storage` → assert request count for `/storage/*` is **zero** and the no-access state renders.
4. Repeat for `/storage/{principal_id}/` and `/storage/{principal_id}/some/path` → zero requests each time.
5. `git diff app/middleware/auth.global.ts` is empty.

**Checkpoint (Phase 1 / US1 complete):** entitled Principals see Storage in the nav and browse normally; non-entitled/Anonymous Principals see no Storage item and, on direct navigation, see the no-access state with zero storage API calls. `npm run build` green.

---

## Phase 2 — US2: Logout sends the Bearer token

### Task 7 [US2]: Attach `Authorization: Bearer <id_token>` to logout

**References:** REQ-09/10/11, AC-07/08/09, D5.

**RED:** `useAuthController.logout()` calls `clearIdToken()` *before* `api.logout()`, and `useAuthAPI.logout()` sends no `Authorization` header — so `invalidateUserTokens()` in the Auth service is a no-op (revocation dormant).

**GREEN:**
1. In `app/composables/useAuthController.ts`, change `logout` to capture the token before clearing:
   ```typescript
   async function logout() {
     const token = getIdToken()
     clearIdToken()
     await api.logout(token)
   }
   ```
2. In `app/composables/useAuthAPI.ts`, change `logout` to accept an optional token and attach the header best-effort:
   ```typescript
   async function logout(idToken?: string | null): Promise<AuthResult<LogoutResponse>> {
     return fetchAPI<LogoutResponse>('auth/logout', {
       headers: {
         ...(idToken && { Authorization: `Bearer ${idToken}` }),
       },
     })
   }
   ```
3. Do **not** change `fetchAPI` or any other Auth method.

**VERIFY:** `npm run build` passes. Manual:
1. With a session, DevTools → Network, click Logout — the `GET /auth/logout` request carries `Authorization: Bearer …`.
2. **Gateway-forwarding check (blocking):** if the header is absent *despite a present token*, the gateway is not forwarding it — escalate to the gateway spec (out of scope for this spec) before considering US2 done. Do not proceed on the assumption alone.
3. Local token + cookie are cleared; the request still succeeds with no header when no token exists.
4. `grep -n "Authorization" app/composables/useAuthAPI.ts` shows the header only in `logout` (and the pre-existing `resendVerificationEmail`); no other Auth call changed.

**Checkpoint (Phase 2 / US2 complete):** logout carries the Bearer token best-effort; revocation is unblocked; all other Auth calls remain token-less. `npm run build` green.

---

## Phase 3 — US3: Cross-tab email-verification sync (bug fix)

### Task 8 [US3]: Make the in-memory token reactive and expose `emailVerified`

**References:** REQ-12/15, AC-11, D7.

**RED:** The in-memory token is a plain `let idToken` with no reactivity; there is no `emailVerified` source for a component to watch, so a stale tab cannot react to a token change.

**GREEN:**
1. In `app/composables/useAuthController.ts`:
   - Change `let idToken: string | null = null` to `const idToken = ref<string | null>(null)`.
   - Hydrate it eagerly once at module scope: `if (import.meta.client) { idToken.value = localStorage.getItem('id_token') }`.
   - Hoist `decodeToken` to module scope (pure) so module-level code can use it; keep returning it.
   - Update `getIdToken()` to return `idToken.value`; update `setIdToken()`/`clearIdToken()` to write `idToken.value`.
   - Add a module-level `const emailVerified = computed(() => { const t = idToken.value; if (!t) return false; const d = decodeToken(t); return d?.email_verified === true })`.
   - Change `isEmailVerified()` to `return emailVerified.value` (signature unchanged — the Route Guard keeps working).
   - Add `emailVerified` to the returned object.
2. Verify all other functions (`isIdTokenValid`, `getPrincipalEmail`, `getPrincipalID`, `getActingIdentity`) still compile against the ref-based `getIdToken()` (they should need no change since `getIdToken()`'s return type is unchanged).

**VERIFY:** `npm run build` passes. Manual (dev server): login, verify `useAuthController().isEmailVerified()` matches the token's `email_verified`; the `emailVerified` ref tracks the current token. Smoke: the dev-server console shows no module-init errors after hoisting `decodeToken` (no import-ordering regression), and navigating `/` unauthenticated then authenticated produces no runtime error.

---

### Task 9 [US3]: Register the cross-tab `storage` listener

**References:** REQ-13/14, AC-10, D6, D8.

**RED:** There is no `storage` event listener anywhere; a tab's in-memory token never refreshes when another tab writes `localStorage['id_token']`.

**GREEN:**
1. In `app/composables/useAuthController.ts`, at module scope, register the listener client-only and HMR-safe via a namespaced window marker (design §3 D8):
   ```typescript
   if (import.meta.client) {
     const ns = (window as any).__fth__ = (window as any).__fth__ || {}
     if (!ns.idTokenStorageSync) {
       ns.idTokenStorageSync = true
       window.addEventListener('storage', (event) => {
         if (event.key === 'id_token') {
           idToken.value = event.newValue
         }
       })
     }
   }
   ```
2. The handler must not write to `localStorage` and must ignore any key other than `id_token`.

**VERIFY:** `npm run build` passes. Manual (two tabs, same origin): set/remove `localStorage['id_token']` in tab B (e.g. via DevTools) and observe `useAuthController().getIdToken()` in tab A reflect the change without reload. HMR: trigger a hot reload in dev and confirm no duplicate listener (a single `storage` event updates the value exactly once). **Note:** this VERIFY is a human-only observation — `npm run build` does not exercise the listener; an agent must not declare it green on build alone.

---

### Task 10 [US3]: Auto-redirect the verification gate when the token flips to verified

**References:** REQ-16, AC-12, D7.

**RED:** `app/pages/auth/email-verification-required.vue` is static — a stale tab stuck here never re-evaluates `isEmailVerified()` and never leaves, even after another tab verifies the email.

**GREEN:**
1. In `app/pages/auth/email-verification-required.vue`, add (keeping all existing resend logic intact):
   ```typescript
   const authController = useAuthController()

   watch(authController.emailVerified, (verified) => {
     if (verified) navigateTo('/', { replace: true })
   }, { immediate: true })
   ```

**VERIFY:** `npm run build` passes. Manual (two tabs): tab A on `/auth/email-verification-required` with a pre-verification session; verify email in tab B; tab A auto-redirects to `/` with no reload. A Principal who navigates directly while already verified is also redirected on mount. Back button does not land back on the gate (replace semantics). **Note:** human-only observation — `npm run build` does not exercise cross-tab behavior.

**Checkpoint (Phase 3 / US3 complete):** a stale tab recognises a cross-tab email verification and auto-redirects to `/`. `npm run build` green.

---

## Cross-cutting verification (after all phases)

- `npm run build` passes from a clean state.
- `git diff --stat` touches only: `app/types/common.ts`, `app/composables/useAuthController.ts`, `app/composables/useAuthAPI.ts`, `app/composables/useStorageAPI.ts`, `app/composables/useStorageController.ts`, `app/layouts/default.vue`, `app/pages/storage/index.vue`, `app/pages/storage/[...path].vue`, `app/pages/auth/email-verification-required.vue`, and the new `app/components/storage/NoAccess.vue`.
- `app/middleware/auth.global.ts` diff is empty.
- No `package.json` change (no new dependencies).
- Existing Cypress specs remain green (they do not assert the Storage item).

---

## Implementation notes (post-implementation record)

**Status: all 10 tasks implemented. `npm run build` green; `npx vue-tsc --noEmit` green.**

### What landed (files touched — matches the cross-cutting list exactly)

| File | Task |
|------|------|
| `app/types/common.ts` | T1 — `forbidden?: boolean` on the failure variant |
| `app/composables/useAuthController.ts` | T2 (`getEntitlements`, `canUseStorage`), T7 (`logout` captures token first), T8 (`idToken` → `ref`, eager client hydration, hoisted `decodeToken`, `emailVerified` computed, `isEmailVerified()` alias), T9 (`storage` listener, `window.__fth__` HMR marker) |
| `app/composables/useStorageAPI.ts` | T3 — `response.status === 403` branch before the generic `!response.ok` branch |
| `app/composables/useStorageController.ts` | T4 — propagate `forbidden` from the access-refresh failure |
| `app/layouts/default.vue` | T5 — `isClientReady` + `items` as a `computed`; template untouched |
| `app/components/storage/NoAccess.vue` | T6 — new shared no-access state (`StorageNoAccess`) |
| `app/pages/storage/index.vue` | T6 — setup-time redirect → `onMounted` + `noAccess` |
| `app/pages/storage/[...path].vue` | T6 — `noAccess` gate before `loadFilesAndFolders()`, `result.forbidden` → no-access state |
| `app/pages/auth/email-verification-required.vue` | T10 — `watch(authController.emailVerified, …, { immediate: true })` + `replace: true` |

Invariants confirmed after implementation: `git diff app/middleware/auth.global.ts` empty; `git diff package.json` empty (no new dependencies).

### Verification actually performed (automated / headless)

- `npx vue-tsc --noEmit -p tsconfig.json` after every task; `npm run build` after Phase 1 and after all phases — both green.
- SSR smoke test on the built output (`node .output/server/index.mjs`): `/`, `/about`, `/storage`, `/storage/abc/`, `/auth/email-verification-required` all return `200` with no module-init errors (validates the eager-hydration guard, the module-scope `computed`, and the hoisted `decodeToken`).
- Prerendered `.output/public/index.html` contains **no** Storage nav item (`lucide:hard-drive` absent, `lucide:codepen` present) — SSR/hydration markup agree, as required by REQ-03 / NFR-03. The only `Storage` substrings in the prerendered HTML are Nuxt color-mode's `localStorage`/`sessionStorage` references.
- `/storage` SSR output is the empty shell (no-access state is client-only, per design §8) — correct, no entitlement evaluated on the server.

### Outstanding — human-only observations (cannot be automated without new test infra)

- Nav gating with a `"storage"` token vs. a token without it (AC-03) and absence of a hydration-mismatch console warning.
- Zero-`/storage/*`-request claim on direct navigation for a non-entitled Principal (AC-04) — the numbered checklist in T6 is the procedure.
- `GET /auth/logout` carrying `Authorization: Bearer …` (AC-07) **and the blocking gateway-forwarding check** (F-17/F-34 in `review.md`).
- Two-tab verification redirect (AC-12) and the single-registration/HMR check (EC-16).

### Spec drift / findings

1. **`responsive-nav-bar.cy.ts` has a pre-existing failure unrelated to this spec.** At the mobile viewport, `cy.get('nav').should('be.visible')` (line 22) matches **two** `<nav>` elements — the menu's and the desktop one inside `div.hidden.md:block` — so the implicit visibility assertion fails on the hidden desktop nav. Same for the `.not('be.visible')` chain, which is not valid Cypress usage. The spec's cross-cutting claim "existing Cypress specs remain green" therefore does not hold **on the baseline either**: this spec's diff to `default.vue` is confined to `<script setup>` (`git show HEAD:app/layouts/default.vue | diff - app/layouts/default.vue` shows zero template changes), so the assertion outcome is identical before and after. `blog-lists.cy.ts` passes. **Not fixed here** — fixing a pre-existing, unrelated test bug is outside this spec's scope (see the request for a decision in the implementation report).
2. **No design drift.** Every implemented shape matches design §5, including the D11 restructure of `storage/index.vue`. Two small, in-design conveniences: `[...path].vue` now holds `const authController = useAuthController()` at setup scope (reused in `onMounted` and the template gate), and `email-verification-required.vue` reuses that same instance in `handleResend()` instead of calling `useAuthController()` inline (identical behaviour — module-scope singleton).
3. **`loadFilesAndFolders()`'s `forbidden` branch additionally covers EC-25** (entitlement revoked mid-session + a storage route change): the next list call 403s and flips the page to the no-access state.
4. **`canUseStorage()` is documented in code as the single source of truth** (JSDoc above the function in `useAuthController.ts`), satisfying REQ-18's "document it" obligation at the call site rather than only in this spec.

### Round 2 — post-review hardening (approved after adversarial re-evaluation)

Changes applied in this round (tests intentionally excluded — NFR-06 stands):

1. **Cross-tab listener defects fixed (D8).** The original window-marker guard prevented double registration but left a stale closure: after an in-place HMR re-evaluation the surviving listener still wrote to the *old* `idToken` ref, silently killing cross-tab sync until reload. The listener now delegates to `window.__fth__.setIdTokenFromStorage`, which every module evaluation reassigns to a closure over the freshest ref — one listener, always the live ref. Also added `event.storageArea === localStorage`: `storage` events fire for `sessionStorage` writes too, which must never hijack the in-memory token.
2. **`isAuthenticated` in `default.vue` is now derived** — `computed(() => isClientReady.value && authController.hasIdToken())` — so cross-tab logins/logouts update the header buttons (previously a plain ref refreshed only on mount/route change: the nav items reacted to token changes but the auth buttons lied until the next navigation). The `isClientReady` gate is load-bearing: eager module hydration fills the token ref before the client's first render, so an ungated computed would return `true` during hydration while the prerendered HTML says "Login" — a hydration mismatch on the prerendered routes. The now-orphaned `updateAuthStatus()` / route watcher / manual reset in `handleLogout()` were removed.
3. **403 observability line moved from `console.debug` to `console.warn`** — debug level is filtered by default in most consoles, which made the signal nearly invisible.
4. **`getEntitlements()` filters non-string entries** before returning — a deliberate, slightly stricter deviation from the spec text (`Array.isArray ? claim : []`). It keeps the declared `string[]` return honest without a cast. Contract authority remains the Auth service; the filter is belt-and-suspenders.
5. **`event.newValue || null` normalisation is the resolution of EC-19** (spec text said the ref "becomes an empty string"; the code now normalises to `null`).

### Round 2 — SSG/SPA correction (deployment model)

Production is **`npm run generate` → S3/CloudFront with an SPA fallback** (CloudFront Function `spa_index_transform` + `404.html` custom error responses), not `node .output/server/index.mjs`. Consequences for this spec:

- The "client-ready flag is a workaround" framing from the review is **retracted**: with no runtime server, per-Principal state can never be baked into prerendered HTML, so the flag is the correct SPA pattern (D2 stands fully). The hydration-mismatch rationale still matters for the four prerendered routes, whose static markup hydrates client-side.
- The BFF/cookie architectural note keeps only its **security** rationale (OWASP guidance against XSS-stealable tokens in `localStorage` applies to SPAs); the "cookies would let SSR evaluate entitlements" rationale is void here.
- The state-changing `GET /auth/logout` note is softened: in an SPA it is a programmatic `fetch`, never a navigable link, so prefetch/crawler risk is theoretical.
- **Verification correction:** `npm run generate` (the production artifact, mandated by the website's AGENTS.md) is now verified in addition to `npm run build`. Confirmed: `200.html`/`404.html` fallbacks emitted, prerendered home contains no Storage item and renders Login/Sign Up, dynamic routes emit no payloads. The earlier SSR smoke test against `.output/server` was not representative of production and is superseded.

### Round 3 — dependency & toolchain refresh to latest stable (Dec 2026)

Full upgrade executed after the owner requested "most up to date, but stable, even across majors":

- **Toolchain:** Node 22.22.2 → **26.14.0** (nvm; mandatory — nuxt 4.7.1 engines floor is `^22.22.3 || ^24.15.0 || >=26`), npm 10.9.7 → **12.2.3** (fixes the arborist `edgesOut` crash that blocked the update on 10.9.x; `~/.npmrc` `prefix` removed for nvm compatibility).
- **Deps:** nuxt 4.7.1, vue 3.5.47, vue-router 5.6.1, @nuxt/ui 4.13.1, @nuxt/content 3.17.0, @nuxt/image 2.2.1, @nuxtjs/robots **7.1.0** (major), @nuxtjs/sitemap **9.3.0** (major), better-sqlite3 **13.2.0** (major). @nuxtjs/turnstile and jwt-decode already latest.
- **DevDeps:** cypress **16.5.0** (major), vue-tsc 3.3.14, @iconify-json updates, @tailwindcss/typography 0.5.20. **TypeScript deliberately stays 6.0.3** — vue-tsc does not work with TS 7 (vuejs/language-tools #6156/#6124; the TS 6.x JS API is still required for `.vue` checking); 6.0.3 is the newest 6.x.
- **CI:** actions/checkout v5→v7, actions/setup-node v5→v7, node-version '22'→'26', terraform_version 1.11.2→1.17.3 (both workflows). Other actions already on latest majors.
- **npm 12 install-scripts gate:** approved better-sqlite3, cypress, esbuild, vue-demi (all legitimate; better-sqlite3/cypress require their scripts to fetch binaries).

**Fixes forced by the upgrade (code):** `@types/node@^26` added explicitly (tsconfig `types: ["node"]` previously resolved only via hoisting); `keywords` moved out of `useSeoMeta` into `useHead({ meta: [...] })` (unhead removed `keywords` and `meta` from the flat SEO input; rendered `<head>` output byte-identical); `Result` re-export removed from `types/storage.ts` and projects' `HealthCheckResponse` renamed `ProjectsHealthCheckResponse` (Nuxt 4.7's module-driven unimport scan flagged both duplicates); Cypress spec hardened for Cypress 16 (see AGENTS.md Known Debt).

**Warning outcome:** the three original warning classes are gone (nuxt-plugin sourcemaps fixed upstream in 4.4.6+/4.7; vueuse `#__PURE__` fixed in @vueuse/core >14.3 via @nuxt/ui 4.13). Remaining: `css.devSourcemap` deprecation ×2 from `@tailwindcss/vite` itself (upstream, cosmetic) and 19 npm-audit items in transitive/dev-only paths (content's nested zod 3.x + socket stack; the offered "fix" is a nonsensical downgrade to @nuxt/content 2.x — accepted as upstream debt).

**Final gates:** `vue-tsc` clean; `npm run generate` green (28 routes; robots.txt + sitemap.xml intact after the majors; keywords meta present in prerendered HTML); `npm run build` green; Cypress **5/5 on Chromium 158** (Electron deprecated in Cypress 16 and never completes CSS transitions headless — `npm run cypress` now passes `--browser chromium`; CI already used `browser: chrome`).

### Round 4 — robots/sitemap majors fixed `indexable` regression + unauthenticated test pass

- **Regression found and fixed:** @nuxtjs/robots v7 derives `indexable` from `site.env === 'production'`; the existing `site.env: NUXT_SITE_ENV || 'dev'` default made every build emit `Disallow: /`, inject `noindex, nofollow` into all prerendered pages, and (via sitemap v9's noindex filter) drop `/about` and `/projects` from sitemap.xml. Compared against the live pre-upgrade site (robots: Allow + Sitemap link; sitemap: 14 URLs). Fixed with `site.indexable: true` in `nuxt.config.ts`. Post-fix: robots.txt = Allow + Sitemap; sitemap = 11 URLs incl. /about and /projects (the 3 fewer vs. live = `robots: false` auth routes now correctly excluded + removed /user/profile route); prerendered pages carry `index, follow` metas. **Deployment note: this fix is part of the uncommitted upgrade set — the prod robots.txt/sitemap.xml behavior only changes when this ships.**
- **Unauthenticated verification against the static preview** (`npx serve .output/public`): HTTP sweep green (/, /about, /blog, /projects, 3 blog posts, robots.txt, sitemap.xml, /_ipx image transform; /storage/** and /auth/** 404 locally is expected — CloudFront supplies the SPA fallback in production). SEO: keywords meta present on home/about/projects/blog post (useHead migration byte-identical), og tags intact. Nav gating: zero `lucide:hard-drive` in prerendered HTML for Anonymous, Login/Sign Up present. Cypress 5/5 on Chromium against the static build.
- **Cypress environment finding:** headless Chromium under Cypress 16 fires 0 rAF frames (proven by instrumentation), so Vue transitions can never complete in tests — enter stays at opacity 0 and leave strands the menu div in the DOM. The responsive spec now asserts the reactive state machine (button icon swaps, menu DOM presence, link existence) instead of transition classes/visibility. See AGENTS.md Known Debt.

### Round 5 — deployed-dev verification (before/after)

Baseline captured from dev.fromthehart.tech before deploy, re-tested after: HTTP sweep identical (all 200); robots.txt/sitemap/noindex metas identical (dev env stays unindexed — the env-aware `site.indexable` preserved it); keywords metas byte-identical; build fingerprint changed (`ZijTzZ6R` → `DitfhqHj`, matching the local generate). **Behavioural change confirmed on dev: the Storage nav item is gone for Anonymous (`lucide:hard-drive` 1 → 0)** — entitlement gating live. Cypress **5/5 against the deployed dev site** (Chromium). Prod-specific state (Allow robots, full 11-URL sitemap, `index, follow` metas) verified locally with `NUXT_SITE_ENV=production`; it applies when the prod workflow ships (which now sets that variable). Auth-gated flows remain human-only.

### Known project-level debts recorded here (not fixed — out of scope)

- **`~` alias conflict:** root `tsconfig.json` maps `~/*` to the project root while Nuxt's build maps `~` to `app/`. Every existing `~` import is type-only (erased at build), which is why this never surfaced before; the first value import through `~/app/...` broke the build this session. Safe today: type-only `~/app/...` imports + `utils/` auto-import for values. A future cleanup should align the alias mapping or migrate to `~/types/...` style.
- **ID token in `localStorage`** (BFF/OWASP): pre-existing architecture; the security note above.
- **Cypress relies on `window.useNuxtApp().isHydrating`** (undocumented internal) to wait out hydration races; works and deterministic today, brittle across Nuxt upgrades.
- **npm audit (19 items):** transitive/dev-path only — @nuxt/content's nested zod 3.x (GHSA-mrhx-c7xc-m3w5) and its socket.io/engine.io dev-preview stack. `npm audit fix --force` would downgrade content to 2.x; rejected. Revisit when @nuxt/content bumps zod.

