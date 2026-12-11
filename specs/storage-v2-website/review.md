# Adversarial Spec Review — Storage v2 Website Integration

I read all four artifacts (Requirements, Design, Tasks). Below are findings by category, with severity.

---

## 1. MISSING REQUIREMENTS

**Finding 1.1 — No expiry/race strategy for signed URLs on long-lived pages**
- **Category:** Missing Requirement
- **Severity:** High
- **Finding:** Hard rule §2.4.6 says "Re-fetch the listing (or batch-sign) when a URL expires." EC-14 restates it as a design concern ("re-fetch the listing/detail"). But **no AC or REQ specifies the trigger, timeout, or UX**. If a user leaves a folder open for 6+ hours and clicks an image, the signed `file_url` in the already-loaded list is dead — the FileViewer opens with a broken `<img>` and no fallback is specified. Requirement-AC traceability has no AC for "signed-URL expiry recovery."
- **Suggestion:** Add AC: "Given a list-level `file_url` fails to load (image `onerror` or non-200), the viewer re-fetches the detail endpoint once; if still failing, show 'This link has expired — refresh the page.'" Add a REQ tying this to NFR-05. Also specify timeline/trash image `onerror` fallback (icon fallback to thumbnail isn't specified for expired `thumbnail_url`).

**Finding 1.2 — `signUrls` method exists but is completely untested/unverified**
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** Design §4.2/d8 says `signUrls` is included "for contract completeness" but "not used by in-scope pages." Yet REQ-03 says "one method per endpoint." No AC, no test, no verification. This is dead code that will bit-rot, and the traceability table (§13) doesn't map it to any REQ. And no AC verifies its wire shape matches `/storage/signed-urls` in §2.1.
- **Suggestion:** Either (a) remove `signUrls` from the API layer (unused ⇒ not built — YAGNI), or (b) add an AC that verifies the request shape (`{ items: [{item_id, thumbnail}] }`) and response mapping against a Cypress stub. If kept, the `SignUrlRequest` type has `{ item_id; thumbnail? }` — verify this matches the contract.

**Finding 1.3 — No AC for the owner-mismatch redirect (REQ-05 / EC-02)**
- **Category:** Missing Requirement
- **Severity:** High
- **Finding:** Design §5 says pages "validate `route.params.owner === actingIdentity` in `onMounted` and redirect to `/storage/{actingIdentity}/` on mismatch." REQ-05 mentions routing but no AC or EC covers this behavior in a testable way. EC-02 only covers the *backend* 404 on owner mismatch, not the client-side redirect. This is a security-relevant UX path (preventing user A's session from rendering user B's owner_id URL). Traceability table (§17) does not map a REQ to this.
- **Suggestion:** Add AC-XX: "Given `route.params.owner` ≠ acting Identity UUID, when the page mounts, then `navigateTo('/storage/{actingId}/', { replace: true })` fires before any storage API call." Add to traceability. Add Cypress coverage.

**Finding 1.4 — Timeline ordering is asserted but not specified against `child_count`/pagination races**
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** AC-13 says "grouped by sort_date." AC-14 says infinite scroll "keeps date grouping correct across page boundaries." Both are asserted. But **no definition of the client-side sort**: AC-12 says "newest-first" but the server sorts. If a new page arrives with an item whose `sort_date` is *after* the last item on the previous page (possible if an upload indexes between page fetches), the merge could produce an out-of-order list *and* a duplicate date header. Requirement lists AC-12 but no AC for deduplication or re-sort on append.
- **Suggestion:** Add AC: "When a subsequent page is appended, items with a `sort_date` newer than the current first item are placed at the top; the group header set is recomputed. Duplicate `item_id`s (re-indexed items) render once." Add test case to Cypress.

**Finding 1.5 — Bulk move to `parent_id = null` (root) not specified**
- **Category:** Missing Requirement
- **Severity:** High
- **Finding:** AC-30 says bulk move calls `{ action: 'move', parent_id, items }` — but **`parent_id` is required in the AC**; the Design §7.5 MoveDialog emits `select(parentId | null)` and mentions "Move to root" — but the single-item `PATCH { parent_id }` for root is undefined, and the bulk `BulkRequest.parent_id?` in Design §3 is optional. What does "Move to root" send on `PATCH` for a single item? `{ parent_id: null }`? Omitted? API may reject. No AC or EC.
- **Suggestion:** Add AC: "Move to root sends `PATCH { parent_id: null }` (or omitted if the API contract says omitted) for single-item; bulk sends `parent_id: null` — verified against the frozen contract." Clarify what Root IS in the wire (null vs `ROOT#{owner_id}` — §2.2 says detail's `parent_id` can be `ROOT#{owner_id}`).

**Finding 1.6 — No AC for `child_count` availability in trash or timeline**
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** AC-28 requires a "hide children" confirmation on trash *when `child_count > 0`*. But the trash view (`GET /storage/{owner}/trash`) response shape is not documented to include `child_count` — §2.1 says "same as root browse" only for browse. The trash list AC-27 does not include `child_count`. This means the trash/live-folder confirmation cannot be driven reliably. Similarly AC-28's `child_count` source is undefined in a trash context.
- **Suggestion:** Add to §2.2 an explicit note that brush only applies to the browse list where `child_count` is present; **or**, if trash has `child_count`, document it. For trashing a folder from *browse* (which is where the confirmation matters), cite that `child_count` comes from the `BrowseData` and add an AC verifying the fixture provides it.

**Finding 1.7 — Missing AC: reserved segment as a real item_id collision**
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** §2.4.5 asserts reserved path segments are never `item_id`s (backend guarantees). But REQ-07 only says "a `400` from browsing a file-with-trailing-slash is surfaced as a friendly message." There's no AC confirming that **a stubbed item named `media` or `trash` (or `uploads`) as `item_id` (which should be impossible per contract) results in a friendly error**, nor that item *name* "media" (a folder named "media") is transacted normally. Also no test coverage in the plan.
- **Suggestion:** Add AC: "Reserved words used as a folder/file *name* (not item_id) work normally." Add to Cypress spec: fixture folder named `media`, assert it navigates correctly.

**Finding 1.8 — No specification for empty-folder-with-children in trash list**
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** §2.5 says trashing a folder makes children unreachable but *not trashed*. The trash list (AC-27) lists items flat. What about restoring a folder? AC-27 says restore fires `POST …/restore` — but does the UI show *which descendants* come back? Is that user-visible? AC-28 covers the confirmation on trash, but not on restore. No AC for restore of a folder with hidden children. Users may be surprised.
- **Suggestion:** Add AC: "Restoring a folder makes its hidden descendants visible again in browse; the trash page shows a note/icon indicating 'restores children'." Or explicitly state in Non-goals that restore behavior is opaque. Either way, close the loop.

**Finding 1.9 — No AC for trash-page open-in-browse / detail**
- **Category:** Missing Requirement
- **Severity:** Low
- **Finding:** AC-27 says trash items offer restore + permanent delete. What if a user clicks a trashed item (or wants to view it) before deleting/restoring? Not specified. Real trash UX usually previews. This is a small gap but not addressed either way (in scope or non-scope).
- **Suggestion:** Explicitly state in deferred/non-goals: "Trash items are not previewable." Or add AC that the click opens the FileViewer (requires detail to still work for trashed items — verify backend allows `GET …/{item_id}` for trashed items; §2.5 only says `PATCH` 404s on trashed items).

**Finding 1.10 — No `error.requestId` handling**
- **Category:** Missing Requirement
- **Severity:** Low
- **Finding:** §2.3 defines `requestId` in the error envelope. AC-37 says "surface `error.message` with no raw token." `requestId` is valuable for support but is entirely ignored — no AC requires it be shown or logged. Given NFR-05 says "never log tokens," it's ambiguous whether `requestId` may be logged.
- **Suggestion:** Add AC: "On 5xx errors, the generic error dialog includes the `requestId` (e.g. 'Reference: abc123') for support." Or explicitly state it's out of scope with rationale.

**Finding 1.11 — No timing/UX spec for optimistic tile removal if item never appears**
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** AC-18 says after 30s a tile becomes "still processing" with manual refresh. But **what happens if the user navigates away and back?** Is the "still processing" tile persisted? Emptied? No AC. Also: what if the PUT *fails* (S3 4xx/5xx/network)? No AC, no UX specified. `useStorageUpload` returns `status: 'error'` (design §6.3) but no AC specifies what UI surfaces.
- **Suggestion:** Add AC: "On PUT failure, the tile shows a red error with retry; the tile is removed on navigation away. If the intent id eventually indexes on a later refresh, the item appears twice (optimistic tile + real item) — dedupe by `item_id` is required." **The double-render race is not handled anywhere** and is a real bug risk. Address it explicitly (dedupe on `pendingUploads` vs `items` by `item_id`).

**Finding 1.12 — No AC verifying no sign of `Authorization` header leakage into logs**
- **Category:** Missing Requirement
- **Severity:** Medium
- **Finding:** NFR-05 says "never logged"; design §9 restates. But there's no AC that verifies it programmatically, and no REQ requiring a lint rule or Cypress assertion. Given the spec is explicit ("grep proves..."), the *token* isn't grep-able; only the URL might be. Add to SC an explicit check.
- **Suggestion:** Add an implementation note: "Console.log must not appear in `useStorageAPI.ts` / `useStorageUpload.ts` / `FileViewer.vue`." Add to Cypress or a grep gate: `grep -n "console\." app/composables/useStorage*.ts` should be empty.

---

## 2. UNSTATED ASSUMPTIONS

**Finding 2.1 — "5 GB" and "50 files" client-side batch limits are asserted but not traced**
- **Category:** Unstated Assumption
- **Severity:** High
- **Finding:** AC-19 states client-side validation: `size ≤ 5 GB`, `batch ≤ 50 files`. §2.1 says nothing about per-file max or batch max — those are **client-invented** limits not in the frozen contract or §2.*. §2.5 does NOT list these. If the backend actually allows 5 GB per file, that's fine; if not, the client accepts a file the backend will reject. Conversely the batch limit of 50 is undocumented server-side (backend contract says "≤ 25 items" for bulk, "≤ 100 items" for signUrls — no upload batch limit is stated). Where did 50 come from?
- **Suggestion:** Cite the source of these limits in §2 (add a line: "Upload batch limit: 50"). If the backend has no limit, either remove client-side limits or document them as UI choice with rationale. Add an EC: "Backend rejects with `BAD_REQUEST` when the actual upload limit is exceeded" — then the UI must handle.

**Finding 2.2 — Content-type inference is undocumented**
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** Design §6.4 lists `inferContentType(fileName)` as a MIME fallback. This is used in upload AC-16, but no AC specifies *why* it exists — the browser always populates `File.type` for known extensions and returns `""` for unknown ones. Assumption: unknown extensions are allowed and the API accepts an empty/inferred content type. Which content type does the intent put if `file.type` is `""` and `inferContentType` returns `""` too? Empty string would fail an upload-intent likely. Not specified.
- **Suggestion:** AC: "If both `file.type` and `inferContentType` are empty, the upload is rejected client-side with 'Cannot determine file type.'" Add to EC-09.

**Finding 2.3 — Assumed `NuxtImg`/`@nuxt/image` behavior with signed URLs**
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** Design §7.2 uses `NuxtImg` for thumbnails. `@nuxt/image` **rewrites URLs** through its provider (ipx, etc.) unless `<NuxtImg :provider>` is set to a pass-through — and this would break signed CloudFront URLs (query parameters get mangled, signatures invalid, cache hosts strip params). **This is a build-time and runtime trap**, and the spec doesn't call it out. No AC, no assumption documented.
- **Suggestion:** Add to Assumptions: "`@nuxt/image` is configured to pass-through signed CloudFront URLs (verify `nuxt.config.ts` `image.provider: 'none'` or a provider that preserves query strings) — or plain `<img>` is used for signed thumbnails." Add AC: "Signed `thumbnail_url` renders without query-string mutation." This is critical — silent breakage otherwise.

**Finding 2.4 — The trailing-slash trailing is a version-pinned assumption**
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** Requirements §11 and Design §5 both anchor `route.path.endsWith('/')` on "verified against `vue-router@5.6.1`." This is *heavily* version-dependent behavior, and Nuxt has its own layer over vue-router (Nuxt 3 uses vue-router 4.x in current releases; "vue-router@5.6.1" is a very old library — see caveat below). The assumption is stated but **the version claim is suspicious**. If anything in the toolchain changes (or the stated version is wrong), the entire routing strategy breaks.
- **Suggestion:** Verify the vue-router version against `package.json`. Add to NFR/Constraints: "Trailing-slash routing depends on `vue-router@X.Y.Z`'s `route.path` preservation — a Nuxt framework upgrade is a breaking change for this spec; re-verify." Also: **Nuxt 3 currently ships vue-router 4, not 5** — this is either a typo or a custom fork. Either way it's a risk.

**Finding 2.5 — The Cypress fake-token bypass is a security-adjacent assumption**
- **Category:** Unstated Assumption
- **Severity:** High
- **Finding:** Design §10.1 relies on `jwtDecode` only decoding (never verifying) a hand-crafted token. This is true **only if the app truly never verifies signatures client-side** — and the spec assumes `auth.global.ts` and `useAuthController` don't check `iss`/`aud`/signature. If they do (even a check for `email_verified`), the tests silently break or, worse, they pass locally but the production behavior differs from the tested behavior. Also `acting_identity` — is that the real claim name? §2.4.3 says "acting Identity's UUID"; the glossary says "acting Identity" but the **claim name** (`acting_identity` in the fake token) is asserted without evidence.
- **Suggestion:** Add an assumption: "The `acting_identity` claim name is verified against the current `useAuthController` implementation — the fake token uses the same claim name." Add a Cypress spec that fails loudly if `getActingIdentity()` returns null (guards against a renamed claim).

**Finding 2.6 — "No new npm dependencies" but design relies on `jwtDecode`**
- **Category:** Unstated Assumption
- **Severity:** Low
- **Finding:** Design §10.1 uses `jwtDecode` — assumed already present. Fine, but not stated as a pre-existing dependency. If it's not installed, T23 cannot proceed without violating NFR-01.
- **Suggestion:** Add to Assumptions: "`jwt-decode` (or equivalent) is already in `package.json` (current website uses it)."

**Finding 2.7 — `parent_id` "may be `ROOT#{owner_id}`" vs `null` inconsistency**
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** Key Entities §10 and Design §3 (`StorageItemDetail.parent_id`) say it "may be `ROOT#{owner_id}`". But Design §7.5 MoveDialog emits `select(parentId | null)` and "Move to root" sends `null`. Which is it on the wire for a move request? What does "omitted" mean vs `null` vs `ROOT#{owner_id}`? The API contract in §2 does not specify. This is a **critical correctness gap** for move.
- **Suggestion:** Add an explicit WI: "Move to root sends `{ parent_id: null }`; the backend translates this to `ROOT#{owner_id}` internally. Omitted `parent_id` on `POST /storage/folders` (create at root) is different from `null`." Confirm against the frozen contract in `from-the-hart-storage/specs/storage-v2/design.md` §5, or add to Open Questions.

**Finding 2.8 — Assumed `refresh()` availability is instantaneous after upload**
- **Category:** Unstated Assumption
- **Severity:** Medium
- **Finding:** D8 / AC-17 say "poll the listing every ~3 s." But polling calls `refresh()`, which calls the browse endpoint and **replaces `items`**. This means after every 3s the grid flickers, breadcrumbs re-render, and — crucially — the user's filter text and selection state are preserved? Not specified. `useStorageBrowse` (design §6.2) doesn't say `refresh()` preserves `selectedIds` or `filterText`; `load()` (called by refresh) may clear `items` transiently. This is a UX bug in the making.
- **Suggestion:** Add AC: "Polling `refresh()` preserves the current filter text, selection, and scroll position; only newly-arrived items are prepended." Specify whether `load()` clears `items` before the next response (flash-of-empty).

---

## 3. DESIGN GAPS

**Finding 3.1 — No error boundary for the pending-upload poll interval**
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** Design §6.3 says the poll runs `setInterval ~3 s refresh()`. Task 22 says "clean up the interval on unmount/folder change." But **no design mentions deduplication across concurrent users/uploads, OR handling when `refresh()` itself errors** (network drop). If `refresh()` fails, does the poll keep firing? Does it abort? Not covered. Also the interval leaks if the component unmounts without cleanup even once (Vue `onUnmounted` is required — is it noted?). The task says "clean up" but doesn't specify the mechanism/hook.
- **Suggestion:** Specify in design §6.3: "Polling uses a tracked `setInterval` cleared in `onUnmounted` and on folder change; failures during poll restart the poll but do not surface an error toast (the PUT already succeeded)." Add to Task 22 acceptance.

**Finding 3.2 — Concurrent uploads have no coordination**
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** AC-19 allows up to 50 files. Design §6.3 says "concurrent; ≤ 50 by contract" — but S3 presigned PUTs may have per-file TTL of 15 min; if 50 large files exceed 15 min, the last PUTs fail with 403 from S3. **No error handling specified for PUT-side 403 (expired presigned URL).** No AC. Also: does the client serialize (parallel N=4) or fire all 50 at once? Browsers limit connections (~6 per origin) so this degrades but isn't a bug; still — no design decision.
- **Suggestion:** Add AC: "PUT failures (`403` from S3 = expired presigned URL) surface as retriable errors on the tile." Add design decision d9: "Polling concurrency is browser-native (no client throttle); 15-min presigned TTL is a hard failure per file — user resubmits." Add EC: "50 files × >15 min aggregate > presigned URL TTL." Recommend best-effort restart on 403.

**Finding 3.3 — `useStorageBrowse` "stateless beyond returned refs" returns `noAccess` but no way to distinguish 403-for-listing vs 403-for-action**
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** Design §6.2 says `forbidden` → `noAccess = true`. But bulk actions, delete, rename — any could return 403 due to a mid-session entitlement loss. The design only specifies `forbidden → noAccess` for `load()`. Do **action** 403s trigger the no-access page? AC-33 says "the no-access state renders with zero `/storage/*` requests" — but that's about *initial* gate. AC-34 says 403 → forbidden → no-access. So the design implies yes: action 403s flip to no-access. But then per-item bulk failures (AC-31) with a 403 would *both* show "failed" in the results *and* show the no-access page. Which wins? Not specified.
- **Suggestion:** Add AC: "An action-time 403 (mid-session) surfaces the no-access state and aborts pending bulk results." Or specify per-item 403 is a per-item failure. Choose and document.

**Finding 3.4 — `useStorageBrowse` and `useStorageUpload` return shapes not fully specified**
- **Category:** Design Gap
- **Severity:** Low
- **Finding:** Design §6.2 shows `return { ... }` — undefined what's included. §6.3 similarly. The Design has enough for T11/T21, but an AI implementer will drift on what's exposed. Also `deleteItem(itemId)` typed as `Promise<Result<void>>` — but the result `code` for FOLDER_NOT_EMPTY lives on `Result<...>.code`; that's fine but the *caller* must check and route to the dialog. Task 17 says this — good — but the composable contract is unclear about whether the composable itself opens the dialog. Currently not.
- **Suggestion:** Specify exact return contract (interface) for both composables in §6.2/6.3.

**Finding 3.5 — Timeline detail overlay not wired**
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** Browse (§7.4) opens `FileViewer` on click. Timeline (§8, media.vue) and trash (§8) **do not** mention opening the viewer. But files are shown with thumbnails and it's natural to click. Either specify that click opens viewer (and how — the design has `FileViewer` as an overlay component, needs wiring), or explicitly state "not openable."
- **Suggestion:** Add REQ for timeline/trash item click → viewer overlay (consistent UX). Or add to Non-goals: "Timeline/trash items are not clickable to preview."

**Finding 3.6 — Cache headers / signed URL caching not specified**
- **Category:** Design Gap
- **Severity:** Low
- **Finding:** NFR-05 says signed URLs are bearer tokens. But `@nuxt/image` may add query params, and browsers may cache the image `src` for a long TTL even after expiry. The `<img :src>` approach means if a stale URL is re-rendered (from router cache) with an expired signature, the image breaks silently. And a signed-URL-after-expiry in an overlay could over-cache. Not addressed.
- **Suggestion:** Add to NFR-05 note: "Signed `file_url`/`thumbnail_url` are rendered with cache-busting or short-lived `img` lifecycle — do not persist across navigation; components that unmount must drop the URL from reactive state."

**Finding 3.7 — Error UX for `SERVICE_UNAVAILABLE` (503) and `INTERNAL_ERROR` (500) not distinguished**
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** §2.3 lists `INTERNAL_ERROR` and `SERVICE_UNAVAILABLE` as codes the website MUST handle "distinctly." Design §9 lumps them all into "generic error with the API message." That's essentially uniform handling — and arguably contradicts "handle distinctly." No retry affordance for 503 (a natural ask). Not specified.
- **Suggestion:** Add AC: "503 renders 'Storage is temporarily unavailable' with a retry button; 500 renders 'Something went wrong' with a requestId if available." Or edit §2.3 to remove "distinctly" if uniform handling is intended — either way align.

**Finding 3.8 — No handling for 401 mid-flight**
- **Category:** Design Gap
- **Severity:** Medium
- **Finding:** §9 says 401 -> "the Route Guard handles redirect; API just surfaces." What does "just surfaces" mean? The 401 error flows back through `Result<...>` with `code: 'UNAUTHORIZED'`, and the caller ??? — no design of what a page does when it receives this. If a page renders an error box with 401 body, that's poor. If it redirects, that's the Route Guard's job — but the design doesn't say the page defers. **Open question:** should `fetchAPI` itself surface a 401 to router redirect?
- **Suggestion:** Specify: any 401 from a storage call triggers `useAuthController.logout()` or a `navigateTo('/auth/login')` via a central handler. Add AC.

---

## 4. RISK AREAS

**Finding 4.1 — Trailing-slash routing is a fragile core strategy**
- **Category:** Risk
- **Severity:** High
- **Finding:** Design §5 and Task 14 hinge on `route.path.endsWith('/')`. Nuxt's `<NuxtPage>`/route matching, and specifically **`strict: false` behavior can normalize paths** in some configurations; SSR/SPA fallback differences can drop the trailing slash. Combined with `prerender: false` (NFR-03) this becomes a **deployment-vulnerability**: if the SPA fallback strips trailing slashes on a hard refresh, the user lands in the "detail" branch even when in a folder. There's no fallback strategy.
- **Suggestion:** Add a fallback: "If `route.path.endsWith('/')` is `false` but `route.params.item` is a UUID, the page HEADS/probes the item detail; if `kind === 'FOLDER'`, replace with the slash URL." This is exactly what EC-03 already does for deep-links. Make it the primary mechanism, not the fallback. Consider abandoning the trailing-slash convention entirely and using a `?view=folder` query param — more resilient.

**Finding 4.2 — Polling every 3s with zero backpressure interacts with limited dev backend**
- **Category:** Risk
- **Severity:** Medium
- **Finding:** D8 says poll every 3s until 30s. With AC-19 allowing up to 50 files, 10 poll cycles × listing = 10 extra GETs per upload batch. Multiple uploads compound. On the dev backend (small Lambda, likely) this can cause rate limits. Also `setInterval` overlapping with slow responses (fetch hasn't returned before next tick) is a known race — the interval doesn't wait.
- **Suggestion:** Add design decision: "Poll uses `setTimeout` chained (not `setInterval`) so a slow response can't overlap. Consider 3→5→10 s backoff." Note the load implication.

**Finding 4.3 — Bulk move does not handle selection across folders**
- **Category:** Risk
- **Severity:** Medium
- **Finding:** AC-29 says multi-select toggles items. If a user selects items in a folder, navigates to another folder, comes back — is selection preserved? Design §6.2 doesn't say. And the bulk move destination picker *also* renders folders; if the user selects items whose parent is the target folder, the server rejects — no client-side guard. This is the "move into self/descendant" case for bulk, which AC-31 doesn't cover, only AC-23 (single) covers it.
- **Suggestion:** Add AC for bulk single/descendant rejection (per-item `failed` in results) + selection is cleared on folder navigation.

**Finding 4.4 — `useStorageGuard.check()` is not reactive against mid-session entitlement changes**
- **Category:** Risk
- **Severity:** Low
- **Finding:** `canUseStorage()` is called once in `onMounted`. If the entitlement changes (re-login, claim removal), the guard doesn't re-evaluate. Also `noAccess` is a `ref` set once. Existing behavior, but the spec says "Preserve existing" so this may be OK — however EC-15 says mid-flight 403 → no-access, which is the ONLY trigger for the post-mount state. Fine, but explicitly note the limitation.
- **Suggestion:** At minimum, add a note in §6.1: "Entitlement is evaluated once at mount; mid-session loss surfaces via API 403 (EC-15), not proactively."

**Finding 4.5 — No cross-tab / cross-tab-state handling**
- **Category:** Risk
- **Severity:** Low
- **Finding:** User logs out in one tab → the other storage tab's `id_token` in `localStorage` is stale. Upload PUTs and API calls will 401. Not addressed. Probably out of scope, but since tokens are the whole auth surface here, mention it.
- **Suggestion:** Add to Non-goals with rationale or handle via a `storage` event listener for `id_token` change (out of scope if declared).

**Finding 4.6 — `canUseStorage()` returning truthy for missing entitlements (fail-open) is asserted but not evidenced**
- **Category:** Risk
- **Severity:** Medium
- **Finding:** EC-01 says "absent/non-array → `[]` → fail-closed" and SC-02 asserts regression-free. But the existing `canUseStorage()` implementation is not shown in this spec, and the assertion is stated, not verified. If it currently fails open, this is a latent security gap being blessed.
- **Suggestion:** Add a Cypress test that visits storage with an entitled-missing token and asserts no storage nav item + no-access state, plus a claim-set-to-[]. Cite the existing test if any.

**Finding 4.7 — File viewer never re-fetches detail**
- **Category:** Risk
- **Severity:** Low
- **Finding:** Design §7.3: "On open, call getItem." No polling of metadata (image EXIF extracted after upload → available only in a subsequent GET). But AC-09 assumes metadata fields exist. For a **just-uploaded image**, the freshly created file may have `media_metadata` unpopulated (worker indexes media metadata too — per §2.5 thumbnail-ready 30s p95, media metadata likely similar). So opening a just-uploaded image may show empty metadata fields indefinitely.
- **Suggestion:** Add AC: "If `media_metadata` is absent on an image/video, the info panel shows 'Metadata processing…' and re-fetches detail on a retry button (or every N seconds for the first M seconds)." Or accept the empty state explicitly.

---

## 5. IMPLEMENTABILITY

**Finding 5.1 — Tasks are NOT grouped into required phases**
- **Category:** Implementability
- **Severity:** High
- **Finding:** The review criteria say "Tasks not grouped into phases (Setup / Foundational / User Stories / Polish)." The tasks file uses custom phases ("Phase 1 — Types & API foundation", "Phase 2 — Guard, routing", etc.) — these roughly map but are **not** the canonical Setup/Foundational/[US]/Polish grouping. There is no explicit mapping from these 10 phases to user stories; the traceability table (§17 in requirements) doesn't align with the task phase numbering. A US-based evaluator cannot find "US1 phase."
- **Suggestion:** Reorganize Tasks into Setup / Foundational / US1..US10 phases, or add an explicit "Phase ↔ US" mapping table. This is a spec-format requirement.

**Finding 5.2 — No `[P]` parallel markers**
- **Category:** Implementability
- **Severity:** High
- **Finding:** Tasks say "tasks that touch the same file are marked; they MUST NOT run in parallel." But **there's no inline `[P]` marker** on any task. And "marked"—where? Task 15/16 (RenameDialog, MoveDialog) touch different files and could be `[P]`; Task 8/9/10 (Breadcrumbs, ItemCard, EmptyState) also different files. The spec requires `[P]` on parallelizable tasks; none are marked.
- **Suggestion:** Add `[P]` markers to each task where files don't conflict. Adopt the standard task format: `Task N [P] [US1] — ...`.

**Finding 5.3 — No `[US#]` labels on user-story tasks**
- **Category:** Implementability
- **Severity:** High
- **Finding:** None of the tasks carry `[US1]`–`[US10]` labels. The spec's canonical format requires it for traceability.
- **Suggestion:** Add `[US1]` to Tasks 8-12 (browse), `[US2]` to 13-14, `[US3]` to 19, `[US4]` to 21-22, `[US5]` to 17 (create), `[US6]` to 15-17 (rename/move), `[US7]` to 17-18, `[US8]` to 20, `[US9]` to 11-12, `[US10]` to 6/13-14/17/18 (or distribute).

**Finding 5.4 — No explicit checkpoint descriptions after each user-story phase**
- **Category:** Implementability
- **Severity:** Medium
- **Finding:** Checkpoints exist at the end of Phase 1, 2, 3, 4, 5, 6, 7, 8, 9 — but these are phase-aligned, not user-story-aligned. If a phase covers multiple US (e.g. Phase 5 covers US5, US6, US7), the checkpoint is one line for three US. A per-story "checkpoint (US5 done)" would allow independent reverting/testing.
- **S
---

## RESOLUTIONS (applied after adversarial review)

Each finding triaged. **Applied** = spec amended; **Rejected** = finding invalid against the actual codebase; **Accepted-as-is** = already covered / consciously out of scope.

| # | Disposition | Where applied |
|---|---|---|
| 1.1 signed-URL expiry recovery | **Applied** | requirements AC-38 + REQ-22; design §7.3/§9; tasks T23 |
| 1.2 `signUrls` dead code | **Applied** | removed from scope — requirements §2.1/§4.1/REQ-03, design §3/§4.2/d8, tasks T3 |
| 1.3 owner-mismatch redirect AC | **Applied** | requirements AC-39 (traces to REQ-05); tasks T23 |
| 1.4 timeline dedup/re-sort | **Applied** | requirements AC-40 (traces to REQ-12); design §6.2 `refresh()` semantics; tasks T23 |
| 1.5/2.7 move-to-root vs `ROOT#{owner_id}` | **Applied (critical correctness)** | `ROOT#{owner_id}` is a **synthetic** parent, not a real ITEM — `PATCH`/bulk-move cannot reparent to it (verified in `service/file/rename.rs`). requirements §2.5/AC-23/REQ-16; design §7.5/d11; tasks T16 |
| 1.6 `child_count` source | **Applied** | AC-28 now scoped to `BrowseData.child_count` (trash list has no `child_count`) |
| 1.7 reserved segment as item *name* | **Applied** | requirements EC-19 (reserved segments apply to the `item_id` URL position, not names) |
| 1.8 restore re-exposes children | **Applied** | §2.5 already states restore re-exposes children; noted as backend behavior |
| 1.9 trash preview | **Applied** | non-goals + design §8 (trash items are restore/delete only) |
| 1.10 `requestId` | **Applied** | design §9 (500 shows optional `requestId`) |
| 1.11 PUT failure + tile dedupe | **Applied** | requirements AC-41 + EC-18; design §6.2/§6.3; tasks T22/T23 |
| 1.12 no `console.log` | **Applied** | tasks cross-cutting grep |
| 2.1 5 GB/50-file limits source | **Applied** | requirements §2.5 cites handover §4 |
| 2.2 content-type inference | **Applied** | requirements AC-42 + EC-17; design §6.3 step 2 |
| 2.3 `NuxtImg` breaking signed URLs | **Applied (critical)** | design §7.2/d10 + assumptions; plain `<img>` for signed URLs; tasks T9 |
| 2.4 vue-router version claim | **Rejected** | `vue-router@5.6.1` **is** the installed version (verified `node_modules/vue-router/package.json`); Nuxt 4.7.1. Reviewer's "Nuxt 3 ships vue-router 4" model is stale. Constraint added (major upgrade = re-verify). |
| 2.5 fake-token claim names | **Applied** | assumptions cite verified claims (`exp`/`email_verified`/`acting_identity`/`entitlements`); tasks T23 adds null-guard |
| 2.6 `jwt-decode` dependency | **Applied** | assumptions |
| 2.8 `refresh()` preserves filter/selection/scroll | **Applied** | design §6.2 `refresh()` semantics |
| 3.1 poll interval cleanup/failure | **Applied** | design §6.3/d9; tasks T22 |
| 3.2 concurrent uploads / presigned TTL | **Applied** | requirements EC-18; design §6.3 step 4 |
| 3.3 action-time 403 | **Applied** | requirements AC-43 (bulk 403 is whole-request, never per-item — the entitlement gate is middleware) |
| 3.4 composable return contract | **Applied** | design §6.2/§6.3 return shapes already specified; `displayItems` dedupe added |
| 3.5 timeline/trash click | **Applied** | design §8 (timeline file click → viewer; trash not clickable) |
| 3.6 signed URL caching | **Accepted-as-is** | NFR-05 + REQ-22 cover non-persistence; plain `<img>` avoids the rewrite trap |
| 3.7 503 vs 500 | **Applied** | design §9 error table split |
| 3.8 401 mid-flight | **Applied** | design §9 + assumptions (surface message; Route Guard re-auth on next navigation) |
| 4.1 trailing-slash fragility | **Accepted-as-is** | EC-03's detail-probe→redirect is the self-healing mechanism (a hard-refresh that drops the slash re-probes and redirects) |
| 4.2 poll backoff/overlap | **Applied** | design §6.3/d9 (chained `setTimeout`, 3→5→10 s) |
| 4.3 bulk selection/move | **Applied** | design §6.2 (selection cleared on navigation); per-item `failed` from server covers self/descendant |
| 4.4 guard not reactive | **Accepted-as-is** | entitlement evaluated once at mount; mid-session loss via API 403 (AC-43/EC-20) — documented |
| 4.5 cross-tab logout | **Applied** | non-goals |
| 4.6 `canUseStorage()` fail-open | **Accepted-as-is** | already implemented fail-closed in `useAuthController` (verified source); T23 adds entitled-missing coverage |
| 4.7 metadata missing for fresh uploads | **Rejected** | `media_metadata` is written at **index** time (≤ 5 s), so a visible item already has metadata — only `thumbnail_url` is async (requirements §2.5 corrected to state this) |
| 5.1–5.4 task format ([P]/[US#]/phases/checkpoints) | **Applied** | tasks.md: Phase↔US map, `[P]`/`[US#]` markers on every task, per-phase checkpoints retained |

**Net changes:** requirements gained AC-38..AC-43, REQ-22, EC-17..EC-20, and several §2/§4 clarifications; design gained d9..d11 and removed `signUrls`/`NuxtImg`/move-to-root; tasks gained the map + markers + new AC coverage + grep gates. One spurious finding (2.4) rejected; two consciously accepted (4.1, 4.6) with rationale.
