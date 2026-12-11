# Tasks: Storage Hardening — Website Integration

> **Status:** Implemented — see "Implementation notes" at the end.
> **Traceability:** each task references `WR-*`/`DL-*`/`MV-*`/`TR-*`/`UP-*`/`TH-*`/`PL-*`/`TS-*` from `requirements.md` and `§` sections from `design.md`. Every code task lists WHAT / HOW / FILES / RED / GREEN / VERIFY / EDGE CASES.
> **Order:** Phase 1 (types + API) is foundational and blocking. Phases 2–6 touch disjoint files and run in parallel once Phase 1 lands (`[P]`). Phase 7 (tests) runs last.
> **US labels:** `[US-WIRE]` wire, `[US-DL]` downloads, `[US-MV]` move, `[US-TR]` trash, `[US-UP]` upload, `[US-TH]` thumbnails, `[US-PL]` polling, `[US-TEST]` tests.

---

## Phase 1: Wire types & API (foundational)

### T001 ✅ [US-WIRE] — Update storage types for the hardening wire shape (WR-1…WR-4, design §3)
WHAT: Reflect the new contract in `app/types/storage.ts`, and keep the one in-app `StorageItemSummary` constructor compiling.
HOW: Add `ThumbnailState`, `StorageErrorCode`, `MoveTarget`, `PurgeFailure`, `PurgeData`. On `StorageItemSummary`/`StorageItemDetail` drop `thumbnail_ready`, add `thumbnail_state: ThumbnailState`, make `content_type?: string`, add `download_url?: string`. Add `content_type: string` to `UploadIntent`. Add `move_to_root?: boolean` to `RenameRequest` and `BulkRequest`. In `StorageBrowser.vue`, update `toSummary()` to emit `thumbnail_state: 'PENDING'`.
FILES: `app/types/storage.ts`, `app/components/storage/StorageBrowser.vue` (toSummary only)
RED: `npm run generate` fails to typecheck (`thumbnail_state` required but absent in `toSummary`).
GREEN: `npm run generate` succeeds; `grep -rn thumbnail_ready app/` is empty.
VERIFY: `npm run generate`
EDGE CASES: `content_type` absent for folders (optional type, no `| null`); `media_type` always present (`"Folder"` for folders); `download_url` optional everywhere.

### T002 ✅ [US-TR] — Add `purgeTrash` to the API composable (TR-1, design §4)
WHAT: One new endpoint wrapper.
HOW: `useStorageAPI` gains `purgeTrash(ownerId): Promise<Result<PurgeData>>` → `POST storage/{ownerId}/trash/purge` (path encoded like the existing methods). `updateItem`/`bulk` need no code change (their request types now carry `move_to_root`).
FILES: `app/composables/useStorageAPI.ts`
RED: `purgeTrash` missing (grep).
GREEN: `npm run generate` succeeds; `purgeTrash` exported in the returned object.
VERIFY: `npm run generate`
EDGE CASES: returns `PurgeData` from the `{ data }` envelope; 403 → `{ forbidden: true, code: 'FORBIDDEN' }` via `fetchAPI`.

---

## Phase 2: Upload queue & polling

### T003 ✅ [P] [US-UP][US-PL] — New `useStorageUploadQueue` composable (PL-1…PL-15, UP-1/UP-2/UP-5/UP-6, design §5)
WHAT: Extract upload state + the single polling job into a module-scope singleton. Additive — old code still present until T005.
HOW: New `app/composables/useStorageUploadQueue.ts` with module-scope `pendingUploads`/`pendingFiles`/`lastUploadedAt`/`active`/`pollTimer`/`ticking` and a lazily-captured `api` (captured once on first call). Implement `UploadEntry` (with `owner_id`/`parent_id?`), `enqueue` (validate name/size; send `file.type` verbatim; PUT with `intent.content_type`; raw `File` body, no `FormData`), `putOne` (XHR with `UPLOAD_PUT_TIMEOUT_MS` + progress; on 2xx → `uploaded` + `lastUploadedAt = now` + `ensurePolling`; on timeout/error/abort → `error`; missing `content_type` → `error`, no PUT), `tick`/`reconcile`/`ensurePolling`/`stopPolling`/`hasLiveWork` (exactly the §5.5 state machine, incl. `ticking` re-entrancy guard and indexed-wins reconcile), `setActive`, `retry`, `refreshNow`, `pendingFor(folderId?)`.
FILES: `app/composables/useStorageUploadQueue.ts` (new)
RED: `grep -rn useStorageUploadQueue app/` empty.
GREEN: `npm run generate` succeeds (composable auto-imports and typechecks, unused).
VERIFY: `npm run generate`
EDGE CASES: `lastUploadedAt` null ⇒ expiry skipped; tick short-circuits when no entry is `uploaded` (skip reconcile only, interval keeps running); expiry flips only `uploaded` → `processing`; hung PUT → `error` via XHR timeout; missing intent `content_type` → error tile, no PUT; `ensurePolling` is the sole interval starter; `ticking` guard prevents overlapping reconciles.

### T004 ✅ [P] [US-PL] — Provider + layout mount (PL-3/PL-7, design §6)
WHAT: Bind route visibility to the queue so the job suspends off `/storage` and resumes on return.
HOW: New renderless `StorageUploadProvider.vue` (`<template />`) with `useRoute()` + `useStorageUploadQueue()`, `watch(() => route.path, p => queue.setActive(p === '/storage' || p.startsWith('/storage/')), { immediate: true })`. Mount it in `layouts/default.vue`.
FILES: `app/components/storage/StorageUploadProvider.vue` (new), `app/layouts/default.vue`
RED: provider absent.
GREEN: `npm run generate` succeeds.
VERIFY: `npm run generate`
EDGE CASES: `setActive` no-ops server-side (`import.meta.client` guard); `active` assignment idempotent so SSR→hydration double-fire is a no-op; `/storage-settings` is **not** a storage page.

### T005 ✅ [P] [US-UP][US-PL] — Rewire `StorageBrowser` to the queue; delete legacy upload code (PL-9…PL-12, UP-3/UP-4, design §7)
WHAT: Replace the local upload/polling machinery with the queue, and remove the now-dead client MIME logic.
HOW: In `StorageBrowser.vue`, delete `pendingUploads`/`pendingFiles`/`pendingById`/`startUpload`/`uploadOne`/`handlePendingAction`/`reconcile`/`startPolling`/`stopPolling`/`pollStep`/`POLL_*`; consume `useStorageUploadQueue()` (`enqueue`, `retry`, `refreshNow`, `pendingFor`). `displayItems` merges this folder's pending tiles (mapped by `toSummary`) with indexed items; **indexed items always win** on `item_id` collision. Delete `app/composables/useStorageUpload.ts`. In `app/utils/storage.ts`, delete `CONTENT_TYPE_BY_EXTENSION`, `inferContentType`, `resolveContentType` (UP-4); keep `validateUploadName`/`validateUploadSize`/`filterItemsByName`/`groupTimelineByDate`/`STORAGE_NO_ACCESS_MESSAGE`.
FILES: `app/components/storage/StorageBrowser.vue`, `app/composables/useStorageUpload.ts` (delete), `app/utils/storage.ts`
RED: `grep -rn "useStorageUpload\b\|resolveContentType\|inferContentType\|CONTENT_TYPE_BY_EXTENSION" app/` non-empty.
GREEN: `npm run generate` succeeds; upload sends `File.type` verbatim (intent) and `intent.content_type` (PUT); no "Cannot determine file type" path remains.
VERIFY: `npm run generate && grep -rn "resolveContentType\|CONTENT_TYPE_BY_EXTENSION" app/ || true`
EDGE CASES: empty `File.type` uploads (no rejection); `UploadEntry.content_type` from the response; retry/refresh wired to `retry`/`refreshNow`; `pendingFor` matches exact `parentId`/root (other folders' uploads not surfaced here).

---

## Phase 3: Move-to-root

### T006 ✅ [P] [US-MV] — `/` root destination in the move dialog (MV-1…MV-5, design §8 + §7 move wiring)
WHAT: Make the library root a valid move destination via `move_to_root`, driven by `/`.
HOW: `MoveDialog.vue`: render the breadcrumb root as `/` (always the library root, never the item's current parent); enable the confirm button at root; emit `select: [MoveTarget]` = `{ move_to_root: true }` at root, `{ parent_id }` inside a folder; drop the stale "synthetic root cannot be a PATCH target" comment. `useStorageBrowse.ts`: `moveItem(itemId, target: MoveTarget)` and `bulkMove(itemIds, target: MoveTarget)` build `{ move_to_root: true }` or `{ parent_id }` bodies. `StorageBrowser.vue`: `submitMove(target: MoveTarget)` passes the target through.
FILES: `app/components/storage/MoveDialog.vue`, `app/composables/useStorageBrowse.ts`, `app/components/storage/StorageBrowser.vue`
RED: move dialog disables "Move here" at root (old behaviour).
GREEN: `npm run generate`; root select emits `{ move_to_root: true }`, folder select emits `{ parent_id }`.
VERIFY: `npm run generate`
EDGE CASES: `move_to_root` and `parent_id` never combined (union type, verified by `tsc`); bulk uses the same target shape; `/` from a deep path still means library root; already-at-root move is an unguarded idempotent no-op (MV-5).

---

## Phase 4: Trash

### T007 ✅ [P] [US-TR] — Empty trash + 409 + retention copy (TR-1…TR-6, design §9)
WHAT: Add the purge action, the non-empty-folder dialog for trash, and the 30-day copy.
HOW: `trash.vue`: add "Empty trash" button (danger, disabled when empty) + confirm dialog (title "Empty trash?", message "Permanently delete all items in trash? This cannot be undone.", confirm "Delete all"); `emptyTrash()` loops `api.purgeTrash` while `truncated` (accumulate `deleted`/`failed`, `MAX_PURGE_CALLS = 100`), shows a live "Deleted N items…" count, and on **any** exit (success, mid-loop non-200, or cap) shows a page-level dismissible results panel (above the list) with the partial count + `failed[]`, re-enables the button, and re-`load()`s the list; on cap append "Some items could not be deleted — try again."; add "Items are permanently deleted 30 days after trashing." under the subnav. `StorageBrowser.vue`: in `submitTrash`, on `result.code === 'FOLDER_NOT_EMPTY'` set `notEmptyTarget` and clear `trashTarget`; remove the `trashDetails` "hidden children" warning.
FILES: `app/pages/storage/[owner]/trash.vue`, `app/components/storage/StorageBrowser.vue`
RED: `grep -rn "hidden until you restore" app/` non-empty; no purge call.
GREEN: `npm run generate`; empty-trash loop + failure summary present; trash 409 reuses the not-empty dialog; old warning gone.
VERIFY: `npm run generate`
EDGE CASES: empty trash → button disabled; loop stops on `truncated:false`; mid-loop non-200 surfaces partial counts + reloads (TR-6); cap hit → "try again" + reload; 403 aborts via `applyError`.

---

## Phase 5: Downloads

### T008 ✅ [P] [US-DL] — Use `download_url` verbatim (DL-1/DL-2, design §11)
WHAT: Stop building download links client-side.
HOW: `FileViewer.vue`: top-bar download button guards on `detail?.download_url` and `download()` sets `link.href = detail.download_url` only (no `link.download = name`); the non-image anchor becomes `<a :href="detail.download_url">` (no `download` attribute).
FILES: `app/components/storage/FileViewer.vue`
RED: `grep -rn "link.download\|:href=\"detail.file_url\"" app/components/storage/FileViewer.vue` non-empty.
GREEN: `npm run generate`; all download affordances use `download_url`.
VERIFY: `npm run generate`
EDGE CASES: `download_url` absent (signing failure) hides the button; `file_url` still used for inline `<img>` + expiry retry; filename correctness is server-side (DL-3).

---

## Phase 6: Thumbnail UX

### T009 ✅ [P] [US-TH] — Thumbnail-led browse card (TH-1/TH-2/TH-5/TH-6, design §10.1)
WHAT: Make the browse card thumbnail-first.
HOW: `ItemCard.vue`: add a full-width media area (`aspect-[4/3]`, `object-cover`) on top. Predicate is exactly `showThumbnail = computed(() => !!item.thumbnail_url)` (no `media_type` condition). `@error` sets a per-item `thumbnailFailed` flag → type-icon tile in the same box (no auto re-fetch). Folders/non-media render a centred type icon (folder icon for `kind === 'FOLDER'`). `loading="lazy"` on thumbnails. Name + size + date move below. Keep selection/menu/pending overlay.
FILES: `app/components/storage/ItemCard.vue`
RED: card still renders a small 40px thumbnail beside text.
GREEN: `npm run generate`; card is thumbnail-led.
VERIFY: `npm run generate`
EDGE CASES: folder/non-media icon tile same size; expired thumbnail → icon (`thumbnailFailed`, no refetch); `READY` without `thumbnail_url` → icon (TH-1); lazy loading.

### T010 ✅ [P] [US-TH] — Thumbnail-only timeline grid (TH-3/TH-4, design §10.2)
WHAT: Replace the timeline's item cards with a near-gutterless thumbnail grid.
HOW: New `StorageTimelineGrid.vue`: square cells (`aspect-ratio: 1/1`, `object-cover`), `gap: 0.125rem`, responsive columns; a cell shows the thumbnail (`loading="lazy"`) when `thumbnail_url` present, else a centred type icon; no text; click emits the item. `media.vue`: render `StorageTimelineGrid` per day group (keeping `groupTimelineByDate` headers), wire click → `viewerItemId`, keep the empty state and cursor pagination.
FILES: `app/components/storage/StorageTimelineGrid.vue` (new), `app/pages/storage/[owner]/media.vue`
RED: timeline still renders `StorageItemCard`.
GREEN: `npm run generate`; timeline is thumbnail-only.
VERIFY: `npm run generate`
EDGE CASES: video/`PENDING`/`NONE` → placeholder icon tile; day headers preserved; empty state preserved; `next_cursor` pagination still works.

---

## Phase 7: Tests & verification

### T011 ✅ [US-TEST] — Update Cypress fixtures (TS-1, design §14)
WHAT: Make stubs match the new wire.
HOW: `storage-helpers.ts`: `detailBody` emits `thumbnail_state` (from `thumbnail_url` presence → `'READY'` else `'NONE'`) instead of `thumbnail_ready`; `folderSummary` omits `content_type`; `imageSummary`/`documentSummary` add `download_url` when a `file_url` is set; intent stubs add `content_type`.
FILES: `cypress/e2e/storage-helpers.ts`
RED: `npx tsc --noEmit -p cypress/tsconfig.json` fails (thumbnail_ready / missing thumbnail_state).
GREEN: cypress typecheck passes; a smoke assertion exercises a folder summary and confirms no `content_type` key is passed through.
VERIFY: `npx tsc --noEmit -p cypress/tsconfig.json`
EDGE CASES: folder `content_type` omitted (not `''`); `download_url` paired with `file_url`; `thumbnail_state` derived from `thumbnail_url`.

### T012 ✅ [US-TEST] — Upload + polling specs (TS-2/TS-5, design §14)
WHAT: Cover the new upload contract and the polling state machine.
HOW: `storage-upload.cy.ts`: assert intent body uses `File.type` verbatim (incl. `''`); assert the PUT `Content-Type` equals the stubbed response `content_type` (`application/octet-stream` for a non-allowlisted input); assert a missing `content_type` produces an error tile and no PUT; remove the "Cannot determine file type" case. Add `cy.clock()`-driven polling assertions: single 10s interval; tile dropped when its `item_id` appears in the browse listing (not gated on thumbnail); 2-min expiry flips `uploaded` → `processing`; a new upload resets the window; a hung PUT is bounded by the XHR timeout. Where real-clock determinism is impractical, assert the queue's observable transitions directly.
FILES: `cypress/e2e/storage-upload.cy.ts`
RED: existing "Cannot determine file type" test references removed behaviour.
GREEN: `npm run cypress -- --spec cypress/e2e/storage-upload.cy.ts` passes.
VERIFY: `npm run cypress -- --spec cypress/e2e/storage-upload.cy.ts`
EDGE CASES: empty `File.type`; non-allowlisted type → octet-stream PUT; missing `content_type` → fail-closed; `lastUploadedAt` reset on new upload.

### T013 ✅ [US-TEST] — Move-to-root specs (TS-3, MV)
WHAT: Cover `/` → `move_to_root`.
HOW: `storage-actions.cy.ts`: at root the dialog's "Move here" is enabled and emits `{ move_to_root: true }` (assert `PATCH` body) for single and bulk; a deep-path `/` click still emits `{ move_to_root: true }` (H6); folder drill still emits `{ parent_id }`; the old "disabled at root" assertion is removed.
FILES: `cypress/e2e/storage-actions.cy.ts`
RED: existing "Move here disabled at root" test fails.
GREEN: `npm run cypress -- --spec cypress/e2e/storage-actions.cy.ts` passes.
VERIFY: `npm run cypress -- --spec cypress/e2e/storage-actions.cy.ts`
EDGE CASES: bulk `{ action:'move', items, move_to_root:true }`; single `{ move_to_root:true }`.

### T014 ✅ [US-TEST] — Trash specs (TS-3/TS-4, TR)
WHAT: Cover empty-trash and trash 409.
HOW: `storage-timeline-trash.cy.ts`: stub `POST .../trash/purge` returning `truncated: true` then `false`; assert the loop issues two calls, accumulates `deleted`, and shows the results panel; assert `failed[]` rows render; assert a mid-loop non-200 still shows partial counts. Remove/replace the "children hidden" warning cases with a `409 FOLDER_NOT_EMPTY` dialog case (in `storage-actions.cy.ts` or the trash spec).
FILES: `cypress/e2e/storage-timeline-trash.cy.ts`, `cypress/e2e/storage-actions.cy.ts`
RED: "hidden children" test references removed copy.
GREEN: `npm run cypress -- --spec cypress/e2e/storage-timeline-trash.cy.ts,cypress/e2e/storage-actions.cy.ts` passes.
VERIFY: `npm run cypress -- --spec cypress/e2e/storage-timeline-trash.cy.ts,cypress/e2e/storage-actions.cy.ts`
EDGE CASES: loop termination on `truncated:false`; failure summary; mid-loop abort partial counts; 409 keeps item.

### T015 ✅ [US-TEST] — Full verification (SC-11, design §16)
WHAT: Gate pass + tidy.
HOW: `npm run generate`, full `npm run cypress`, `npx tsc --noEmit -p cypress/tsconfig.json`; confirm `thumbnail_ready`/`resolveContentType`/`CONTENT_TYPE_BY_EXTENSION`/`inferContentType` are gone from `app/` + `cypress/`.
FILES: —
RED: any gate red.
GREEN: all green (design §16 Definition of Done).
VERIFY: `npm run generate && npx tsc --noEmit -p cypress/tsconfig.json && npm run cypress`
EDGE CASES: N/A.

---

## Phase 8: Post-review revision (owner request)

### T016 ✅ [US-TH] — Timeline tiles sized from the full image (supersedes TH-3/TH-4)
WHAT: Stop cropping timeline tiles to a square and stop depending on a thumbnail that does not exist for small sources.
HOW: `StorageTimelineGrid.vue` renders images from `file_url` (`?? thumbnail_url`), measures `naturalWidth/naturalHeight` on `@load` into an `item_id → ratio` map, and lays out justified rows per Google Photos' rules: container `flex flex-wrap items-start gap-0.5` + `container-type: inline-size` + `--row-height: clamp(10rem, 17cqw, 15rem)` (with a `15vw` fallback declaration), tile `flex: <ratio> 1 calc(var(--row-height) * <ratio>)` + `aspect-ratio: <ratio>`, and a zero-basis `::after` filler so an under-filled final row keeps the target height instead of stretching. Non-images and failed loads keep the square type-icon tile.
FILES: `app/components/storage/StorageTimelineGrid.vue`
RED: `renders each tile from the full image at its real aspect ratio` fails (tile used `thumbnail_url`, fixed 1:1); `justifies rows like Google Photos…` fails with "rows in the day group: expected 1 to be above 1" (zero flex basis put a whole day on one line).
GREEN: tile `src` is `file_url`, the inline style carries the measured ratio, an 8-photo day group wraps to rows whose heights match within 1.5 px and whose widths are flush with the grid (±3 px), and a lone 16:9 photo stays under 60 % of the grid width.
VERIFY: `npm run generate && npx cypress run --spec cypress/e2e/storage-timeline-trash.cy.ts`
EDGE CASES: source ≤512 px with `thumbnail_state: 'NONE'` still renders; a READY item ignores its derivative; videos/audio/documents stay icon tiles; `@error` falls back to the icon tile; unmeasured (below-the-fold, lazy) tiles stay square until measured; a panorama wider than the grid shrinks to fit instead of overflowing.

### T017 ✅ [US-TH] — Browse cards fall back to the full image on `thumbnail_state: 'NONE'`
WHAT: Stop showing a permanent type icon for every image source ≤512 px (which never gets a derivative).
HOW: `ItemCard.vue` gains `imageSource`: `thumbnail_url` when present → else, for `kind === 'FILE' && media_type === 'Image'` with `thumbnail_state === 'NONE'`, `file_url` → else nothing. `PENDING` deliberately keeps the icon (its derivative is coming). `showThumbnail` becomes `!thumbnailFailed && !!imageSource`.
FILES: `app/components/storage/ItemCard.vue`
RED: `falls back to the full image when the service will never make a thumbnail` fails — no `<img>` under `[data-item-id="small"]`.
GREEN: the `NONE` image renders `file_url`; a `PENDING` image and a `NONE` document render no `<img>`.
VERIFY: `npm run generate && npx cypress run --spec cypress/e2e/storage-browse.cy.ts`
EDGE CASES: `READY` without `thumbnail_url` → icon (never a broken image); non-image with `NONE` → icon (a document's `file_url` must not enter an `<img>`); `@error` on the full-size fallback → icon, no refetch.

---

## Phase 9: Bulk trash & restore (BR-1…BR-4)

### T018 ✅ [US-TR] — Bulk trash from browse (BR-1, SC-12)
WHAT: Selection can trash many items in one request instead of hard-deleting them.
HOW: `BulkRequest.action` widens to `'delete' | 'move' | 'trash' | 'restore'` (`BulkAction` type alias); `useStorageBrowse.bulkTrash(ids)` → `api.bulk({ action: 'trash', items })` then clear + refresh; `BulkActionBar` gains a **Trash** action (before the destructive Delete); `StorageBrowser` adds a confirm (`"N selected items will be moved to trash."`, not danger-styled) and reuses the bulk-results panel. **No client-side folder check** (BR-4) — a `409 FOLDER_NOT_EMPTY` arrives as a `failed` row inside a `200`.
FILES: `app/types/storage.ts`, `app/composables/useStorageBrowse.ts`, `app/components/storage/BulkActionBar.vue`, `app/components/storage/StorageBrowser.vue`
RED: `bulk-trashes selected items and renders per-item results` fails — no "Trash" button in the selection bar.
GREEN: one `POST /storage/bulk` with `{ action: 'trash', items: [...] }`; ok rows leave the listing; the failed row shows the server's error verbatim.
VERIFY: `npm run generate && npx cypress run --spec cypress/e2e/storage-actions.cy.ts`
EDGE CASES: empty selection → actions disabled; selecting a non-empty folder → failed row, folder stays; §2 server cap on batch size is not mirrored client-side.

### T019 ✅ [US-TR] — Bulk restore on the trash page (BR-2, SC-13)
WHAT: Multi-select in trash so many items can be restored in one request.
HOW: `trash.vue` gains the browse selection affordance (Select/Done, per-row checkbox labelled `Select {name}`, inline `N selected` bar with **Restore** + **Cancel**) and `bulkRestore()` → `api.bulk({ action: 'restore', items })`, rendering `results` verbatim and dropping `ok` rows. No confirm dialog (non-destructive, idempotent).
FILES: `app/pages/storage/[owner]/trash.vue`
RED: `bulk-restores selected trashed items` fails — the trash page has no selection affordance.
GREEN: one `POST /storage/bulk` with `{ action: 'restore', items }`; restored rows disappear; failures render verbatim.
VERIFY: `npm run generate && npx cypress run --spec cypress/e2e/storage-timeline-trash.cy.ts`
EDGE CASES: per-row Restore keeps working; selection cleared after the batch; a failed row stays listed and is cleared from the selection.

### T020 ✅ [US-TR] — Restore all trash (BR-3, SC-14)
WHAT: The inverse of "Empty trash".
HOW: `RestoreData` type + `useStorageAPI.restoreTrash(ownerId)`; `trash.vue` extracts the purge loop into `runTrashWideOperation(verb, step)` and drives both "Empty trash" and "Restore all" from it (same `MAX_TRASH_OPERATION_CALLS = 100`, live count, page-level dismissible panel, reload on exit, `applyError` after the reload on a mid-loop non-200).
FILES: `app/types/storage.ts`, `app/composables/useStorageAPI.ts`, `app/pages/storage/[owner]/trash.vue`
RED: `restores the whole trash by looping until the service stops truncating` fails — no "Restore all" action and no `restoreTrash` wrapper.
GREEN: two `POST .../trash/restore` calls for `truncated: true → false`, accumulated `restored`, panel shown, list reloaded, button re-enabled.
VERIFY: `npm run generate && npx cypress run --spec cypress/e2e/storage-timeline-trash.cy.ts`
EDGE CASES: disabled on an empty trash; cap → "try again" + reload; mid-loop non-200 → partial count + error; a concurrently restored item is skipped by the service, not by the client.

### T021 ✅ [US-TR] — Select all + request batching (BR-5, SC-15)
WHAT: A selection affordance needs a bulk toggle, and an "all" selection can exceed the service's 25-id request shape.
HOW: `BulkActionBar` gains `total` / `allSelected` props and a **Select all ⇄ Clear** button; `StorageBrowser` computes `allVisibleSelected` over `filteredItems` (filter respected, loaded pages only) and `toggleSelectAll`; `trash.vue` gets the same toggle over its loaded rows. `app/utils/storage.ts` exports `MAX_BULK_ITEMS = 25` and `chunkForBulk`; `useStorageBrowse.runBulk(action, ids)` and `trash.vue`'s `bulkRestore` send sequential batches and merge `results`.
FILES: `app/utils/storage.ts`, `app/composables/useStorageBrowse.ts`, `app/components/storage/BulkActionBar.vue`, `app/components/storage/StorageBrowser.vue`, `app/pages/storage/[owner]/trash.vue`
RED: `selects every visible item and batches the action to the request limit` fails — no "Select all" button.
GREEN: 27 loaded items → one click selects them all (toggle reads "Clear"), the action issues two requests (25 + 2) covering every id exactly once; the trash page behaves the same for restore.
VERIFY: `npm run generate && npx cypress run --spec cypress/e2e/storage-actions.cy.ts,cypress/e2e/storage-timeline-trash.cy.ts`
EDGE CASES: empty page → button disabled; filter active → only matching items are selected; `Clear` empties without leaving select mode (Cancel still exits); a failed batch returns the server's error instead of silently dropping the rest.

### Defects surfaced while building Phase 9

1. **Bulk results showed raw UUIDs for succeeded rows** (pre-existing, visible in `bulk delete`/`bulk move` once a test asserted an `ok` row). `labelFor()` resolved names from the live listing, which the post-mutation `refresh()` had already emptied. Fixed by snapshotting names **before** the request (`captureNames` + `nameResults`), and `BulkResultRow` now carries its own `name`. The same pattern is used by the trash page's bulk restore.
2. **`cypress/e2e/storage-helpers.ts` declared `StorageRequest` twice** (declaration merging) and had no `body`, so a stub could not assert a request body. Merged into one interface with `body?: unknown`. Found while writing the batching spec.
3. **`cy.contains('button', 'Restore')` became ambiguous** once "Restore all" existed. Tests now scope to the row (`[data-item-id]`) and the bulk bar now exposes `aria-label="Restore selected"`, which is also the correct accessible name when "Restore all" is adjacent.

Trash rows also gained `data-item-id`, matching the cards/tiles so specs never need positional selectors.

---

## Implementation notes (session 1)

All tasks above are implemented and verified. Gates: `npm run generate` green, `npx vue-tsc --noEmit` green, `npx tsc --noEmit -p cypress/tsconfig.json` green, full Cypress suite 58/58 green **against `.output/public`** (not the dev server).

### Drift from `design.md`

1. **§5.4 — entry mutation must go through the reactive proxy.** Mutating the `UploadEntry` object captured in `enqueue` does not schedule a re-render (the array `ref` wraps elements in proxies on read). `putOne` therefore takes an `item_id` and mutates via `update(itemId, patch)`, which looks the entry up through `pendingUploads.value`. Found by the first upload spec (tile never left the progress state).
2. **§5.7 — `refreshNow()` is not `tick()`.** `tick` early-returns when no entry is `uploaded`, so calling it for a `processing` tile would be a no-op, breaking PL-11. `refreshNow()` is a separate re-entrancy-guarded reconcile (it also considers `processing` entries) that stops polling once nothing is live. `reconcile()` still only *drops* entries whose `item_id` is listed, so nothing else changes.
3. **§7 — the browser needs a reload when a tile is dropped.** `reconcile()` fetches the folder listing itself, so the grid would lose the pending tile without gaining the indexed item. `StorageBrowser` watches `queue.pendingFor(folderId).length` and issues one silent `browse.refresh()` when it shrinks (indexed item wins the freed slot). Cost: one extra browse per drop (asserted in `storage-upload.cy.ts`).
4. **§9 — the purge abort message is applied *after* the reload.** `load()` clears the page error, so setting it inside the loop body made the mid-loop failure invisible. `emptyTrash` records the abort and calls `applyError` after `await load()`. Found by the mid-loop-abort spec.
5. **§5.5 — reconcile targets are wider than "among `uploaded` entries".** Targets are built from **all** pending entries and the drop filter has no status check, per PL-6 ("drop any pending entry whose `item_id` now appears"). No behavioural difference — an entry can only be listed after its PUT landed — but the code is looser than §5.5's wording.
6. **`UPLOAD_PUT_TIMEOUT_MS`** (PL-13) was named but not valued in the design; set to `120_000` (the same as the polling window) with a one-line reason.
7. **§5.2 — the queue's public surface is trimmed to what is consumed.** `pendingUploads`, `lastUploadedAt` and `tick` are no longer returned (nothing read them; `tick` stays module-private behind the interval). `MAX_UPLOAD_BATCH` is no longer exported. Re-add a member only when a caller needs it.
8. **§5.6 — `setActive` is `import.meta.client`-guarded.** Module-scope `ref`s are an SSR cross-request hazard in general (Nuxt recommends `useState`); this one is safe because every writer is client-only and the shipped artifact is a static SPA, but the guard keeps prerendering from writing `active`, and the contract is documented on the composable + in `AGENTS.md` so it is not "fixed" later.
9. **§10.2 — the timeline is a justified grid sized from `file_url` (T016), not a square thumbnail grid.** Driven by a service fact discovered while validating: `thumbnail.rs` skips derivatives for sources ≤512 px on both edges (`skip_permanently`), so those images would be permanent placeholders. Consequences: timeline tiles download full-size images, and a tile is square until its image is measured (reflow). Both are documented in `design.md` §10.2 and in the website `AGENTS.md` Known Debt.

### Test notes

- Polling specs use `cy.clock(Date.now(), ['Date', 'setInterval', 'clearInterval'])` + short **real** waits. Faking only those three keeps XHR/fetch real; the reconcile fetch still needs a real event-loop turn, so `cy.wait('@alias')` inside a tick loop is unreliable (it can resolve against an already-recorded request) — use `cy.wait(<ms>)` and assert on recorded request counts instead.
- Timeline tiles carry no text, so timeline specs key on `[data-item-id]` (TH-3).
- `storage-helpers.ts` derives `thumbnail_state` from `thumbnail_url` presence and omits `content_type` for folders; `download_url` is stubbed alongside `file_url`.

### Docs updated in this session

- `CONTEXT.md`: new **Thumbnail State** term; **Trash** rewritten (409 on non-empty folders, 30-day retention, purge); **Upload Intent** rewritten (normalized `content_type`, `useStorageUploadQueue`); **Signed URL** now names `download_url`.
- `AGENTS.md`: the module-scope queue contract (Nuxt Conventions) and three Known Debt entries (`npm run serve` has no SPA fallback; the `cy.clock` function subset + real-wait pattern; what the polling/upload specs do and do not cover).
- No ADR in this repo (`docs/adr/` lives in the service repos) and no open `TODO.md` entry covers this work, so nothing outside the website repo was changed.

### Repo finding (not fixed here — out of spec scope)

`npm run serve` is a bare `npx serve .output/public`, which **404s any `/storage/**` document request** (no SPA fallback). `npm run cypress` against it therefore cannot run the storage specs at all. CI is unaffected only because the Cypress step is gated behind `RUN_TESTS`. Local runs need a 200.html fallback (a ~40-line static server was used for this session's verification). Suggested follow-up: point the `serve` script at a fallback-aware server, or document the gap in `AGENTS.md`.

