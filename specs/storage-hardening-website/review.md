# Adversarial Spec Review

I read requirements, design, and tasks as a single unit and cross-checked them against each other and against their stated contract. The overall document is unusually well-structured (numbered REQs, glossary, Given/When/Then-ish ACs, RED/GREEN tasks), but there are still real gaps that a coding agent would have to guess at. Below, findings are grouped by severity, then by category.

---

## HIGH severity

### H1. **Category**: Missing Requirement — Trash 409 error code is not typed or enumerated
**Severity**: High
**Finding**: TR-3 requires handling `409 FOLDER_NOT_EMPTY`, and design §7 says `result.code === 'FOLDER_NOT_EMPTY'`. But nowhere in the spec is `Result` / `error.code` shape defined, nor is `FOLDER_NOT_EMPTY` declared as a typed error code. WR-3 declares `PurgeFailure` and `PurgeData` but not the client-side `Result` or its `code` union. The agent will have to invent the error-code taxonomy. The `submitDelete` path is referenced as precedent but never shown.
**Suggestion**: Add a `StorageErrorCode` type (or extend the existing one) that explicitly includes `'FOLDER_NOT_EMPTY' | 'BAD_REQUEST' | 'FORBIDDEN' | …`, and cite the definition in `useStorageAPI.ts`. Add a task edge case stating which other codes exist so the `switch` on `code` in TR-3 is exhaustive and type-checked.

### H2. **Category**: Design Gap — Polling `tick` runs but ignores PUTs still in flight
**Severity**: High
**Finding**: Design §5.5 says "if no entry is `uploaded`: return — nothing can be indexed yet." But PL-4 says "While no PUT has completed, ticks run but the expiry check is skipped." These are subtly inconsistent: the tick returns early if there is no `uploaded` entry, which means **if the very first upload PUT is slow (say, 90s on a large file), the 2-minute expiry window is never armed, and when the PUT completes at 90s, `lastUploadedAt` is set to `now` — but there is no per-tick evidence that the timer was ever "running"**. More fundamentally, the ticking interval is started by `ensurePolling()` on `enqueue`, before any PUT completes. So the tick fires at 10s, 20s, 30s… does nothing, because there are no `uploaded` entries yet. This is not harmful, but it means 10-20 wasted API-cleanup cycles per slow upload; worse, if the PUT never completes (network hang), the interval spins forever because `hasLiveWork()` returns true for `uploading` and expiry is skipped, so the interval never stops. The spec says PL-7 stops on "window expiry", but the window never arms without a PUT.
**Suggestion**: Either (a) start the interval only after the **first** PUT transitions to `uploaded` (and keep it running while `uploading` exists), or (b) explicitly state that `uploading` entries are deadline-bounded by an XHR timeout, and that a hung PUT is handled by the XHR timeout — but the XHR timeout is not specified. Add a requirement covering "stuck uploading" and a task edge case.

### H3. **Category**: Missing Requirement — No error-path requirements for `purgeTrash` mid-loop state consistency
**Severity**: High
**Finding**: Design §9 says `emptyTrash()` runs a loop and on `!r.success` breaks out via `applyError`. But there is no requirement (and no task edge case) saying what happens if, say, calls 1–3 succeed and call 4 returns 403 (owner changed, session expired) — is the previously-deleted count surfaced? Are the `failed[]` entries shown? Does the list re-`load()`? The design says completion "clears the list (re-`load()`)" only on the truncated-false path, so on a mid-loop abort the item count in the UI goes stale.
**Suggestion**: Add TR-1a: "On non-200 mid-loop, surface the partial `deleted` count and accumulated `failed[]` in the results panel, and reload the trash list." Add the corresponding task edge case in T007.

### H4. **Category**: Design Gap — Purge confirmation dialog content is undefined (danger-level)
**Severity**: High
**Finding**: TR-1 says "button + confirm dialog" but the confirm dialog has no required content. Permanently deleting everything in the trash is a destructive, irreversible action per the requirements; the dialog should state irreversibility, show the count of what will be deleted (if known), and use a destructive confirm label. None of this is specified, and T007's RED/GREEN only checks the button.
**Suggestion**: Specify the confirm-dialog copy and require it to say "Permanently delete all items? This cannot be undone." If the item count is available client-side, require it to appear in the confirm; otherwise, explain why not.

### H5. **Category**: Missing Requirement — Move-to-root is not guarded by "already at root"
**Severity**: High
**Finding**: MV-1 says at root "the confirm button is enabled and emits `{ move_to_root: true }`." If the user opens the move dialog on an item **already at root** and confirms at root — that's a no-op move. Some backends return 400 on a self-move; some return 200; the spec does not say what the website should do. `MV-1` also does not say whether the dialog should disable the "Move here" button when the destination equals the current parent, nor what happens for a bulk selection where all items are already at root.
**Suggestion**: Add a requirement: "Selecting `/` when the item's current `parent_id` is root (or, for bulk, when every selected item is at root) is a no-op: the confirm button is disabled, or (choose one) the move is still issued and success is a no-op." State which behaviour is required and add a Cypress test.

### H6. **Category**: Implementability — No `/` root distinction between "library root" and "current root" in the move dialog
**Severity**: High
**Finding**: The move dialog navigates a folder tree; the current item may itself be at root or in `A/B`. When the user opens the dialog and clicks `/`, does that mean "root of the tree" or "root of the current item"? MV-1 asserts it's the library root, but there's no requirement saying "The breadcrumb's `/` node is always the library root and never the item's current parent." A UI implementer could reasonably render "the item's current location" as `/`. `T006` says "render the breadcrumb root as `/`" but not that `/` means library root specifically after navigation.
**Suggestion**: Add a sentence in MV-1: "The breadcrumb's `/` is always the library root (`ROOT#{owner}`), and clicking it resets the destination to root — not to the moving item's current parent." Add a test: open move dialog for an item in `/A/B`, click `/`, confirm emits `{ move_to_root: true }`.

### H7. **Category**: Missing Requirement — Download `Content-Disposition` filename correctness is asserted but not verified
**Severity**: High
**Finding**: SC-3 says "a file with a Unicode/spaces name downloads under the correct name." This depends on the **server** sending `Content-Disposition: attachment; filename=...` (referenced in DL-1 design: "server sets Content-Disposition: attachment"). Nothing in the requirements or design verifies that the server does so, nor does any test verify the downloaded filename. A Cypress download test cannot easily assert the filename — but the requirement is not backed by anything. If the server mislabels the filename, the website cannot fix it (and DL-2 forbids client-side assembly).
**Suggestion**: Either (a) downgrade SC-3 to "downloads with whatever filename the server sends (`download_url` verbatim)", or (b) add a test asserting the anchor `href` exactly equals the stubbed `download_url` and that no `download` attribute is set — this is what the website actually controls. Explicitly state the filename correctness is a **server-side** guarantee and out of the website's scope.

### H8. **Category**: Unstated Assumption — No source-of-truth for `Result.code` enumeration and `applyError` semantics
**Severity**: High
**Finding**: Design §7 and §9 both use `applyError(r.error, !!r.forbidden)` and `result.code === 'FOLDER_NOT_EMPTY'`. Neither `Result`, `applyError`, nor `forbidden` is defined in this spec. The agent must guess whether `Result` is a discriminated union, what fields it has, and what `applyError` does on generic/forbidden errors. `StorageBrowser.vue` is asserted to already have `submitDelete` that does exactly this, but no interface is documented.
**Suggestion**: Add a short §"Existing API contract (assumed)" section listing `Result<T>` shape, `applyError(error, forbidden)`, and `useStorageAPI()` return signatures. This is an implementability blocker for T002/T005/T007.

---

## MEDIUM severity

### M1. **Category**: Missing Requirement — No acceptance criterion for the pending-tile conflict/dedup ordering
**Severity**: Medium
**Finding**: Design §7 says `displayItems` "merges this folder's pending tiles (mapped by `toSummary`) with indexed items (dedup by `item_id`, unchanged)." But how is dedup implemented? Pending first and filtered out? Indexed first and pending filtered out? These have different visual consequences if an indexed item exists with an incomplete thumbnail (which is exactly the PL-6 rule — the tile should be dropped when indexed, regardless of thumbnail state). The task says "dedup by `item_id` (unchanged)" but the pre-existing rule (from storage-v2) may not be "indexed wins"; and PL-6 introduces a new race between "indexed" and "still cached as pending until the next `tick`."
**Suggestion**: State explicitly: "When a pending entry's `item_id` appears in the indexed response, the pending entry is *not* rendered — the indexed item always wins, regardless of `thumbnail_state`." Add an edge case to T005.

### M2. **Category**: Missing Requirement — Purge results panel location/lifetime
**Severity**: Medium
**Finding**: TR-2 says "on completion a dismissible results panel lists per-item failures (reusing the bulk-results visual style)." But there is no requirement for where it appears, how it is dismissed, or whether it survives a trash-list `load()`. Design §9 says the list is cleared on completion. If the panel lives in a component that is unmounted by the reload, "reusing the bulk-results visual style" becomes ambiguous — is it page-level or component-level?
**Suggestion**: State that the results panel is rendered at the trash page level, above the trash list, and persists until dismissed (or until navigation). Add a task edge case.

### M3. **Category**: Design Gap — `pendingFor(folderId?)` does not specify whether title-bar tiles for a folder path are included
**Severity**: Medium
**Finding**: PL-9 says "Pending tiles render only in the `StorageBrowser` of their target folder (matched by `parentId`/root)." `StorageBrowser` can be on a sub-folder; `pendingFor(folderId?)` is queried with the browser's current folder. But if the browser is at root and a pending upload targets `/A/B`, does that tile render at root? `pendingFor` presumably matches exact `parentId`, so no. Explicit enough by implication, but there is a UI decision: should the root show a "pending upload started in `/A/B`" affordance? Not specified — could be a UX complaint.
**Suggestion**: Add explicit "Not included: pending uploads for other folders are not surfaced anywhere except their exact target folder" (or specify a badge/indicator at root).

### M4. **Category**: Missing Requirement — Thumbnail `@error` fallback behaviour is undefined after TH-2 restructure
**Severity**: Medium
**Finding**: T009 says "expired thumbnail falls back to icon (existing `@error` path kept)." But `thumbnail_url` expires (per DL-2, "expiry retry comparison" for `file_url`); a thumbnail `@error` — is the fallback the type icon, or the placeholder, or a re-fetch? Old behaviour was in the storage-v2 code, but the spec does not document it. Given TH-2 restructures the card entirely, "existing `@error` path kept" is not enough for an agent to reproduce it faithfully.
**Suggestion**: Write out the `@error` handling contract: "On `<img @error>`, set a per-item `thumbnailFailed` flag and render the type-icon tile in the same aspect box. Do not retry fetch." Add a task edge case for this specific case.

### M5. **Category**: Unstated Assumption — `active` flag semantics when uploads enqueue off storage routes
**Severity**: Medium
**Finding**: `enqueue` (design §5.3) is called from `StorageBrowser.startUpload` — so on `/storage/...`. But the polling `active` flag is set by watching `route.path`. If a user starts an upload on a storage page and immediately navigates to, say, `/settings`, `setActive(false)` fires and `stopPolling()` runs. The PUT is still in flight (`uploading`) — its completion updates `lastUploadedAt` and calls `ensurePolling()`, which correctly no-ops because `active === false`. Fine. But what about **return-to-storage**? The `watch(() => route.path, …, { immediate: true })` fires on re-entry; `setActive(true)` runs and `ensurePolling()` restarts. So far so good — **except** that PL-3 says "the interval starts the moment the first upload-intent response arrives and the current route is under `/storage/**`." A user could enqueue, navigate away within the enqueue window (intents are async), and the intent response could arrive off-storage. Then `ensurePolling()` no-ops; nav back later restarts. This is a corner case that is not explicitly resolved.
**Suggestion**: Add a requirement: "If `enqueue` completes while `active === false`, polling is deferred until the next `active` transition to true — the upload stays in `pendingUploads` in the meantime." Also add a test case.

### M6. **Category**: Design Gap — `MAX_PURGE_CALLS = 100` cap has no UX for the partially-completed state
**Severity**: Medium
**Finding**: T007 says "cap hit → 'try again' message" and design §9 says "if the cap was hit, show 'Some items could not be deleted — try again.'" But is the button re-enabled? Does the accumulated `failed[]` still show? Is `truncated` retained anywhere? Does the trash list get `load()`-ed? These are the questions an implementer must answer, and none is specified.
**Suggestion**: State exactly: "(a) on cap hit, show the results panel, re-enable the button, keep `failed[]` visible, reload the trash list; (b) the button shows the current `deleted` count in its label." Add a Cypress test for the cap-hit state.

### M7. **Category**: Missing Requirement — 400 BAD_REQUEST on `move_to_root + parent_id` mutual exclusion has no test
**Severity**: Medium
**Finding**: §2.1 says "`move_to_root: true` is mutually exclusive with `parent_id` → 400 BAD_REQUEST." MV-3 says "the union makes the pair unrepresentable." So the website can **never** send the bad body — which is correct. But: no test asserts that the website cannot construct the bad body (a TypeScript-only guarantee). And no test asserts the website **behaviour** if the server somehow returned 400 (it wouldn't from this client). MV-3 is satisfied by the type system alone, which means it has no runtime test — but the requirements should still be marked as verified (via `tsc`).
**Suggestion**: Add SC-4 sub-bullet: "The type system enforces mutual exclusion — verified by `tsc --noEmit`." Or (better) explicitly state MV-3 is verified-by-construction, so a reviewer knows the test suite doesn't need one.

### M8. **Category**: Unstated Assumption — Large trash performance
**Severity**: Medium
**Finding**: SC-5 says "a huge trash completes without a UI deadlock." But how "huge"? 3 pages × 100 = 300 items per call. If trash has 10,000 items, that's ~34 calls at 300/call, with a live-count in the UI. Each call is a network round-trip. Is there a requirement that the loop must be sequential (per design §9 it is), which means ~34 sequential requests, potentially 30+ seconds? The UI has to remain interactive during that. TR-2 asserts "confirm button shows an in-progress state" but says nothing about the modal staying open (yes/no), or whether the trash behind it can scroll.
**Suggestion**: Either add an NFR ("Purge of 10k items completes in under N seconds or degrades to a background-cancellable process") or explicitly downgrade SC-5 to "loop terminates without a runaway loop; count updates live." Right now SC-5 is vague and unmeasurable.

### M9. **Category**: Missing Requirement — Thumbnail UX: no NFR for browse/timeline image loading
**Severity**: Medium
**Finding**: TH-2 and TH-3 add large `aspect-[4/3]` and `aspect-square` `object-cover` images, which naturally require eager fetching and grid-item-level loading. There is no NFR for lazy loading, `loading="lazy"`, decoding hints, or grid density on mobile. 100-item folders with full-thumbnail fetches are a real regression over the older design. NFR-3 addresses *polling* HTTP, not *browse* HTTP.
**Suggestion**: Add NFR: "Thumbnails in browse/timeline use `loading="lazy"`; timeline tiles above the fold are fetched eagerly and below the fold lazily; on a folder of 500 images, initial paint is < 1s (measured in Cypress via `cy.intercept` count)." Or, if unacceptable, explicitly defer.

### M10. **Category**: Design Gap — `StorageUploadProvider` route-watcher and SSR
**Severity**: Medium
**Finding**: Design §6: provider does `watch(() => route.path, p => queue.setActive(p.startsWith('/storage')), { immediate: true })`. On SSR, `route.path` is accessible and the watcher will run — `setActive` calls `ensurePolling`, which is guarded by `import.meta.client`. Fine. But the watcher itself is registered during SSR — and Vue will warn about watching a reactive outside of setup? No, this is inside `<script setup>`. But the interaction of `immediate: true` on the server, then again on hydration, means `setActive` fires twice — once on the server (no-op due to client guard) and once on hydration. No requirement covers this. It's not a bug but is unspecified behaviour.
**Suggestion**: Add a task note in T004: "The watcher runs on both SSR and client; `setActive` is guarded by `import.meta.client` in `ensurePolling`/`stopPolling`; verify double-fire on hydration is a no-op (idempotent `active` assignment)." Or use `onMounted` to defer the watcher.

### M11. **Category**: Missing Requirement — `StorageTimelineGrid` scroll behaviour and paging
**Severity**: Medium
**Finding**: `media.vue` currently has timeline paging/cursor loading (implied, since `TimelineData` exists). Replacing the card group with a grid may break the "load more on scroll" or "load next page" anchor if the grid changes the item height. No AC says paging must still work.
**Suggestion**: Add AC: "Timeline paging (next-page fetch, infinite scroll or explicit button) continues to work with the new grid, verified by a Cypress case that scrolls and asserts a second page fetch."

### M12. **Category**: Design Gap — `MediaType` and `media_type` for folders
**Severity**: Medium
**Finding**: `StorageItemSummary` has `media_type: MediaType` with no optional marker, and folders are `kind: 'FOLDER'`. What is `media_type` on a folder? `'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'OTHER'`? Is it `'OTHER'`? Or is the field actually omitted for folders too? WR-1 only discusses `content_type` and `thumbnail_state`. The sample code in design §3 also leaves `media_type: MediaType` non-optional. If folders omit `media_type` on the wire, `tsc` will accept it (existing behaviour — it did for `content_type` before WR-1, so why not `media_type`?), but Cypress fixtures and rendering predicates that use `media_type` to decide the tile icon may render `undefined`. TH-2 says "folders and non-media files render a centred type icon" — so the folder-icon branch is by `kind`, but non-media is by `media_type`. Where does that leave `undefined` `media_type`?
**Suggestion**: Add to WR-1/§3: "`media_type` on folders is either `'OTHER'` (existing server rule) or is absent — verify against `dto/*` and state the answer; `ItemCard`/`StorageTimelineGrid` treat absent `media_type` as `'OTHER'`." Add a task edge case.

### M13. **Category**: Unstated Assumption — Auth token refresh during long-running purge loop
**Severity**: Medium
**Finding**: A 34-call sequential purge can take 30+ seconds. Auth tokens (depending on provider) may refresh mid-loop. The spec has no requirement for handling 401 mid-loop. Design §9's `if (!r.success)` branch says "applyError and break" — so 401 becomes a generic error and the loop stops. Is that acceptable? If the token was refreshed and the request just needed a retry, the loop aborts at a stale call.
**Suggestion**: Add a requirement: "Purge loop uses `fetchAPI` which already handles auth refresh (see precedent), so per-call 401 → refresh → retry — verified against existing `Result`-based fetch path." Or explicitly state "server-issued 401 aborts the loop; the user restarts the operation."

### M14. **Category**: Implementability — No Given/When/Then format for acceptance criteria
**Severity**: Medium
**Finding**: Every SC in §5 is prose-y: "SC-1 — `thumbnail_ready` appears nowhere in `app/` or `cypress/`…" That's a static-analysis criterion, not a Given/When/Then. SC-2 "Folder responses omit `content_type`" is a wire-shape assertion. SC-10 is prose. The reviewer-category list explicitly calls for Given/When/Then binary criteria. Requirements and tasks are decent at this ("RED: … GREEN: …") but §5 Success Criteria is not Given/When/Then.
**Suggestion**: Rewrite each SC as Given/When/Then: "Given a folder summary response, when it is stubbed without `content_type`, then browse renders a folder tile and no type label; verified by cypress test X." This also improves implementability.

### M15. **Category**: Missing Requirement — Folder `thumbnail_state` values
**Severity**: Medium
**Finding**: `thumbnail_state` is always present. What values can a **folder** have? `'NONE'` presumably; but does the server ever send `'PENDING'` for a folder (i.e. is `PENDING` for files only)? TH-1 says `PENDING` and `NONE` are visually identical, so it doesn't matter for rendering, but the type is `'PENDING' | 'READY' | 'NONE'` — safe. However, no test verifies that a folder always has `NONE` (or doesn't). If the server sends `'READY'` on a folder by mistake, T009's rendering would require handling it.
**Suggestion**: Add to Assumptions: "Folders always carry `thumbnail_state: 'NONE'` (verified against `service/file/browse.rs`). If a folder ever carries `'READY'` with no `thumbnail_url`, treat as `NONE`." Or add a task edge case in T009.

---

## LOW severity

### L1. **Category**: Missing Requirement — Polling job survives "SPA session" unspecified
**Severity**: Low
**Finding**: PL-1 says "survives route changes within the SPA session. A full page reload clears it." Assumption 4 repeats. But what about Nuxt's client-side navigation triggering a page-level full reload? Or opening a new tab? Undefined. Likely out of scope, but it's a "silent" assumption.
**Suggestion**: Add explicit out-of-scope line: "No cross-tab or cross-reload persistence."

### L2. **Category**: Design Gap — `refreshNow` exposed but no test asserts idempotency when called mid-tick
**Severity**: Low
**Finding**: `refreshNow` calls `tick()` directly. If the user clicks "Refresh" while the interval tick is in flight (say, still awaiting a browse response), does `refreshNow` re-enter `reconcile` concurrently? `tick()` body begins with `if !active or !hasLiveWork(): stopPolling(); return`. It doesn't guard against concurrent execution. Two overlapping reconciles could double-remove entries — harmless — but a Cypress clock test might be flaky. No test asserts this case.
**Suggestion**: Add an in-flight guard (`if (ticking) return`) at the top of `tick`, plus a test case. Or explicitly document "concurrent ticks are safe because `drop` is idempotent by `item_id`."

### L3. **Category**: Missing Requirement — Glosary term "storage pages" is used but not tested
**Severity**: Low
**Finding**: Glossary defines `storage pages` as "Any route whose path starts with `/storage`." PL-3 uses `/storage/**`. If a future route is `/storage-settings` or `/my-storage`, is it a storage page? Path prefix `/storage` matches `/storage-settings`. Not a bug per se, but the route predicate should be `path === '/storage' || path.startsWith('/storage/')`.
**Suggestion**: Tighten the definition to `path === '/storage' || path.startsWith('/storage/')` and update the code in §6.

### L4. **Category**: Missing Requirement — `upload_url` PUT body shape
**Severity**: Low
**Finding**: Design §5.4 says the PUT is "XHR `PUT` to `intent.upload_url` with `Content-Type: intent.content_type`." It never says the PUT body is the raw `File`. This is implied by "upload" but the exact request form is not stated (`file` as the whole body is XHR's natural form; `fetch` also supports it). An implementer might wrap it in `FormData`.
**Suggestion**: State "body is the raw `File` object (no `FormData`); progress is reported via `XMLHttpRequest.upload.onprogress`."

### L5. **Category**: Missing Requirement — Purge `/trash/purge` URL encoding for `ownerId`
**Severity**: Low
**Finding**: `purgeTrash(ownerId)` builds `POST storage/{ownerId}/trash/purge`. If `ownerId` contains characters requiring percent-encoding (Unicode, `/`), is the path escaped? Compare against existing `updateItem`/`bulk` — presumably the same pattern is followed, but the spec does not say so.
**Suggestion**: State "path parameters use the same `encodeURIComponent` policy as existing `useStorageAPI` methods." Covered by code, but explicit here prevents a reviewer flagging it.

### L6. **Category**: Design Gap — `UploadEntry.status: 'error'` behaviour after route leave
**Severity**: Low
**Finding**: PL-8 says `uploaded` → `processing`; `uploading` is left to its XHR. What about `error`? If a PUT fails and the user has navigated away, `hasLiveWork()` excludes `error` (only `uploading`/`uploaded`), so `ensurePolling` won't restart. But when the user returns to `StorageBrowser` in the target folder, the error tile reappears via `pendingFor`. Is it still `error`? Yes. Fine. But `retry` re-enqueues, and `enqueue` runs `validateUploadName/validateUploadSize` **again** — which could fail if the file was mutated (unlikely with `File`). Not a bug, but not stated.
**Suggestion**: Add: "`retry` re-validates name/size; if now invalid, the error is shown in-place (same `uploadError` path) without removing the entry."

### L7. **Category**: Risk — No rollback/feature-flag plan
**Severity**: Low
**Finding**: The design §14 deployment note says "the upload intent `content_type` field is additive" — but it isn't, for a website that must echo it on the PUT. If the deployed backend didn't yet return `content_type`, the website would PUT with `Content-Type: undefined`, likely a 403 on the presigned URL (server signs with a different content-type). The spec calls this "backward-compatible with an already-deployed hardened Storage service," but there's no rollback plan or feature-flag for the case where a backend is not yet hardened.
**Suggestion**: Add to Assumptions or §14: "If the backend has not returned `content_type` (unlikely per Assumption 1), the website must fail closed (block uploads) rather than PUT with a mismatched content-type. Add a Cypress case for `content_type: undefined` in the intent stub."

### L8. **Category**: Missing Requirement — `showThumbnail` logic in `ItemCard` not defined
**Severity**: Low
**Finding**: Design §10.1 says "`showThumbnail` logic is unchanged in spirit — still driven by `thumbnail_url` presence." What is the exact predicate? TH-1 specifies "both `PENDING` and `NONE` render type icon; `thumbnail_url` only present when `READY`." So the predicate is `!!item.thumbnail_url`. But "in spirit" is vague. Cite the exact expression.
**Suggestion**: Replace "in spirit" with the actual predicate: `const showThumbnail = computed(() => !!item.thumbnail_url)`.

### L9. **Category**: Missing Requirement — `StorageTimelineGrid` gap and aspect ratio hard-coded
**Severity**: Low
**Finding**: TH-3 says "~2px gutters, square `object-cover` cells." "~2px" is ambiguous. `gap-0.5` in Tailwind = 2px (0.125rem at 16px root). Fine. But is `aspect-square` the required ratio? If item sizes are unknown (per Assumption 5), `square` is chosen — but if a future change wants non-square, no field exists. Not a bug.
**Suggestion**: State literally `gap: 0.125rem; aspect-ratio: 1/1`. This is what the spec already commits to; no ambiguity, but the tasks' "gap-0.5" implies it.

### L10. **Category**: Missing Requirement — No Definition of Done / QA checklist
**Severity**: Low
**Finding**: The spec has no "Definition of Done" (e.g., PR checklist: all SCs verified, all Cypress specs green, `tsc` green, `npm run generate` green, no regressions in v2 specs). T015 says "confirm gone"; SC-11 says "pass"; but there is no single checklist that a reviewer runs through.
**Suggestion**: Add a §9 "Definition of Done" enumerating the gates: `npm run generate` green, `npx tsc --noEmit -p cypress/tsconfig.json` green, Cypress green, `grep`-verification for `thumbnail_ready` / `CONTENT_TYPE_BY_EXTENSION` empty, all SCs spot-checked.

### L11. **Category**: Missing Requirement — No requirement for timeline empty state
**Severity**: Low
**Finding**: `media.vue` shows an empty state today; the new `StorageTimelineGrid` component must also have an empty state. Not specified.
**Suggestion**: Add AC: "Empty timeline shows the existing 'no media' empty state; the new grid is not mounted."

### L12. **Category**: Implementability — No VERIFY for `storage-helpers.ts` beyond type-check
**Severity**: Low
**Finding**: T011 only verifies `tsc` — but the helper functions are used in every spec, so a broken helper breaks every test anyway. Still, `T011`'s RED is "tsc fails", which is not what the helper fixture serves. Could add a smoke test that stubs a folder summary and asserts `content_type` is absent.
**Suggestion**: Add a small assertion in the trash or browse spec that exercises a folder summary and confirms no `content_type` key is passed through.

### L13. **Category**: Risk — No handling for "thumbnail_state: 'READY' but thumbnail_url absent"
**Severity**: Low
**Finding**: §2.1 says "`thumbnail_url` remains: present only when `thumbnail_state === 'READY'`." It does not state the inverse: "`thumbnail_state === 'READY'` implies `thumbnail_url` is present." If the server ever sends `READY` with no URL (bug), TH-1 says "`thumbnail_url` remains the sole signal for rendering a thumbnail." So the tile falls back to the type icon. Good — but there is no requirement stating this explicitly.
**Suggestion**: Add to TH-1: "`READY` without `thumbnail_url` renders the type icon (tolerated; per NFR-4 the website must not break on the wire being ahead of the type)."

### L14. **Category**: Implementability — No task labels `[P]` and `[US*]` despite the review criteria
**Severity**: Low
**Finding**: The reviewer category list says tasks must be grouped into phases (they are), use `[P]` parallel markers, and `[USn]` user-story labels. The tasks do not use `[P]` markers (T003–T010 are all "can run in parallel once Phase 1 lands" — but nothing in the task headings themselves says so), and no `[US1]` etc. labels tie each task to a user story.
**Suggestion**: Add `[P]` to the headings of T003…T010 (once Phase 1 lands) and label them `[US-UP]`, `[US-TR]`, etc. This is trivial but the reviewer-checked categories require it.

### L15. **Category**: Implementability — No RATIONALE blocks for major design decisions
**Severity**: Low
**Finding**: The reviewer categories call for "Design decisions missing rationale (Context/Options/Rationale/Consequences)." Two big decisions (module-scope singleton composable; 10s/2-min constants) are described but the alternatives (e.g., "keep polling in `StorageBrowser` but lift to layout via provide/inject"; "make cadence configurable via env") are not contrasted.
**Suggestion**: Add two short RATIONALE blocks: (a) module-scope singleton vs provider-composable vs provide/inject, (b) fixed cadence why 10s not 5s, why 2-min not 30s (the requirements say "documented with their reason" in NFR-5 but the design doesn't actually document it — a violation of NFR-5!).

### L16. **Category**: Missing Requirement — No AC for `UploadEntry.content_type` in `toSummary`
**Severity**: Low
**Finding**: Design §7 says `toSummary(entry)` sets `content_type: entry.content_type`. UP-5 says `UploadEntry.content_type` is the normalized response value. But what does the pending tile display in its info area before upload completes? The normalized content_type — so a user uploading a `.txt` file sees `text/plain` (or `application/octet-stream`). This is correct but not documented, and could look like