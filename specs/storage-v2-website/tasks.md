# Tasks: Storage v2 — Website Integration

> Each task references acceptance criteria (`AC-*`) from [requirements.md](./requirements.md) and design artifacts (`§`, `REQ-*`) from [design.md](./design.md). Tasks are ordered by dependency but independently executable within their phase.
>
> **Verification model:** `npx vue-tsc --noEmit` after every task; `npm run generate` at phase checkpoints (it is the deploy artifact); `npx tsc --noEmit -p cypress/tsconfig.json` + `npm run cypress` (Chromium) for Cypress changes; targeted manual checks against dev for real-backend flows (upload→visible, signed URLs).
>
> **On RED:** this spec forbids new test infrastructure, so RED is a prose statement of the currently-broken behavior plus a manual reproduction run **before** editing — except the Cypress tasks (T23), whose RED is the absence of the spec and whose GREEN is a passing `cy.intercept` spec. GREEN is the code change; VERIFY is the type/generate/cypress gates plus the stated manual checks.
>
> **Parallelism:** tasks that touch the same file are marked; they MUST NOT run in parallel. Otherwise tasks are file-independent and can be interleaved. `[P]` = parallelizable; tasks without `[P]` either share a file with a sibling or must run after an earlier task in the same phase.
>
> **Phase ↔ User Story map:**
>
> | Phase | Tasks | User Story |
> |---|---|---|
> | 1 — Types & API | T1–T5 | foundation |
> | 2 — Guard & routing | T6–T7 | US10, US1 |
> | 3 — Browse UI | T8–T12 | US1, US9 |
> | 4 — File viewer | T13–T14 | US2 |
> | 5 — Folders/rename/move/delete/trash | T15–T18 | US5, US6, US7 |
> | 6 — Timeline | T19 | US3 |
> | 7 — Multi-select bulk | T20 | US8 |
> | 8 — Upload | T21–T22 | US4 |
> | 9 — Tests | T23–T24 | all |
> | 10 — Docs | T25–T27 | docs |

---

## Phase 1 — Types & API foundation

### Task 1 [foundation] [P]: Add `code?: string` to `Result<T>`

**References:** REQ-02, D11, §3.

**RED:** there is no typed way for the storage layer to surface the backend `error.code` (needed for `FOLDER_NOT_EMPTY`, `NOT_FOUND`, etc.); `app/types/common.ts` has `{ success: false; error: string; forbidden?: boolean }`.

**GREEN:** in `app/types/common.ts`, change the failure variant to:
```typescript
| { success: false; error: string; forbidden?: boolean; code?: string }
```
Leave the success variant and every other definition unchanged.

**VERIFY:** `npx vue-tsc --noEmit` passes (optional field — backward compatible).

---

### Task 2 [foundation] [P]: Rewrite `app/types/storage.ts` with v2 types

**References:** REQ-01, §3, §10 (requirements).

**RED:** the file holds v1 types (`StorageItem` with `resource_id`/`is_folder`, `FileMetadata` with `file_name`, `StorageAccessResponse`) that no longer match the wire.

**GREEN:** replace the file contents with the v2 types from design §3 (`ItemKind`, `MediaType`, `BreadcrumbEntry`, `StorageItemSummary`, `BrowseData`, `TimelineData`, `MediaMetadata` discriminated union, `StorageItemDetail`, `PageParams`, `UploadFileRequest`/`UploadIntent`/`UploadsData`, `CreateFolderRequest`, `RenameRequest`, `BulkRequest`/`BulkItemResult`/`BulkData`). Delete the v1 types entirely and do **not** add signed-URL types (deferred).

**VERIFY:** `npx vue-tsc --noEmit` will now fail on the old `useStorageAPI`/`useStorageController`/pages (expected — they are rewritten in T3/T4/T7+). Confirm the errors are confined to those files; proceed in this phase.

---

### Task 3 [foundation]: Rewrite `useStorageAPI` (12 verbs + shared `fetchAPI`)

**References:** REQ-03, §4, AC-33..AC-37.

**RED:** `useStorageAPI` is GET-only (`getFilesAndFolders`, `getStorageAccess`, `getFileMetadata`) and imports v1 types.

**GREEN:** rewrite `app/composables/useStorageAPI.ts` to design §4: a shared `fetchAPI<T>` (Bearer header; `403`→`forbidden`/`code:'FORBIDDEN'`; `204`→`{ success:true, data: undefined as T }`; non-2xx parses `error.code` + `error.message`; network-error fallback) plus the 12 methods with signatures from §4.2. Set `Content-Type: application/json` on the JSON-bodied methods (do **not** add a `signUrls` method — deferred).

**VERIFY:** `npx vue-tsc --noEmit` (the API file itself compiles; remaining errors are in the old pages/controller).

---

### Task 4 [foundation] [P]: Delete `useStorageController`

**References:** REQ-04, REQ-CLEANUP-01, §2.

**RED:** `app/composables/useStorageController.ts` holds cookie logic (`getStorageAccess`, `areStorageTokensValid`, `STORAGE_TOKEN_KEY`) and passes through to the old API.

**GREEN:** delete `app/composables/useStorageController.ts`. (Its only callers — `[...path].vue` and `FileViewer.vue` — are rewritten/deleted later; the entitlements spec's `forbidden` propagation concern is now handled inside `useStorageAPI.fetchAPI`, so nothing is lost.)

**VERIFY:** `npx vue-tsc --noEmit` errors only in the files yet to be rewritten; `grep -rn "useStorageController\|areStorageTokensValid\|getStorageAccess" app/` returns nothing after T7/T13.

---

### Task 5 [foundation] [P]: Add storage pure helpers to `app/utils/storage.ts`

**References:** REQ-19, AC-32, AC-13, AC-19, §6.4.

**RED:** `app/utils/storage.ts` contains only `STORAGE_NO_ACCESS_MESSAGE`; no filter/group/validate helpers exist.

**GREEN:** keep `STORAGE_NO_ACCESS_MESSAGE`; add:
- `filterItemsByName(items, query)` — case-insensitive name substring.
- `groupTimelineByDate(items)` → `{ label, items }[]`, grouped by local calendar day of `sort_date` (label = `toLocaleDateString` with `{ year:'numeric', month:'long', day:'numeric' }`).
- `validateUploadName(name)` → error string | null (single segment, no `/`,`\`, leading `.`, `..`, no leading/trailing whitespace, ≤ 255 chars).
- `inferContentType(fileName)` → MIME fallback by extension (empty-string-safe).

**VERIFY:** `npx vue-tsc --noEmit`.

**Checkpoint (Phase 1):** v2 types + API + helpers in place; cookie controller gone. The app does not compile end-to-end until the pages/components are rewritten (Phase 2+).

---

## Phase 2 — Guard, routing skeleton, sub-navigation

### Task 6 [routing] [US10]: Add `useStorageGuard`

**References:** REQ-20, AC-33, §6.1.

**RED:** each storage page re-implements the entitlement check + acting-Identity redirect inline; with four pages, that duplicates the guard.

**GREEN:** create `app/composables/useStorageGuard.ts` with `noAccess` ref and `check(): string | null` (design §6.1): non-entitled → `noAccess=true`, return null; missing acting Identity → `navigateTo('/auth/login')`, return null; else return the acting Identity UUID.

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 7 [routing] [US1]: Replace `[...path].vue` with nested route pages + sub-nav

**References:** REQ-05..REQ-08, §5, §8.

**RED:** `app/pages/storage/[...path].vue` is path-based and calls the deleted controller; there are no `[owner]` routes, timeline, or trash pages.

**GREEN:**
1. Delete `app/pages/storage/[...path].vue`.
2. Rewrite `app/pages/storage/index.vue`: keep the entitlement gate via `useStorageGuard`, redirect to `/storage/{actingId}/` (replace).
3. Create `app/components/storage/StorageSubnav.vue` (Browse/Timeline/Trash links for the active `ownerId`).
4. Create `app/pages/storage/[owner]/index.vue`, `media.vue`, `trash.vue`, `[item].vue` as minimal shells that: run `useStorageGuard`, validate `route.params.owner === actingId` (redirect on mismatch), render `StorageNoAccess` when `noAccess`, and render `StorageSubnav` + a placeholder. `[item].vue` additionally branches on `route.path.endsWith('/')` (placeholder text for folder-browse vs detail) per §5.

**VERIFY:** `npx vue-tsc --noEmit` (the whole app should now compile again, modulo not-yet-written components referenced only in later tasks — if a shell references a not-yet-written component, leave it out until that task). `npm run generate` succeeds.

**Checkpoint (Phase 2):** `/storage/**` compiles and serves the four shells; nav item still lands on `/storage` → redirect.

---

## Phase 3 — Browse UI

### Task 8 [browse] [P] [US1]: Rewrite `Breadcrumbs.vue` (API-driven)

**References:** AC-03, REQ-09, §7.1.

**RED:** `Breadcrumbs.vue` derives breadcrumbs from `route.params.path` (names in the URL).

**GREEN:** rewrite to props `{ ownerId, breadcrumb: BreadcrumbEntry[] }`; render "My Storage" → `/storage/{owner}/` then one link per entry → `/storage/{owner}/{item_id}/`; final entry is a plain span.

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 9 [browse] [P] [US1] [US4]: Rewrite `ItemCard.vue` (thumbnail + icon + selection + pending)

**References:** AC-05, AC-29, AC-17/18, §7.2.

**RED:** `ItemCard.vue` uses `item.is_folder`/`item.resource_id` and renders icons only.

**GREEN:** rewrite to props `{ item: StorageItemSummary, selectable?, selected?, pending? }` and emits `open`, `toggleSelect` per §7.2: a plain `<img>` thumbnail for `Image`/`Video` with `thumbnail_url` (not `NuxtImg` — it may rewrite signed query params), icon fallback otherwise (folder/image/video/audio/document/unknown), checkbox in select mode, progress/processing overlay when `pending`.

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 10 [browse] [P] [US1]: Add `EmptyState.vue`

**References:** EC-16, D9, §7.6.

**RED:** no shared empty-state component exists; each page would hand-roll one.

**GREEN:** create `app/components/storage/EmptyState.vue` with props `{ icon, title, message }` and a default action slot.

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 11 [browse] [US1] [US9]: Add `useStorageBrowse`

**References:** REQ-04, REQ-09..REQ-10, REQ-16..REQ-19, §6.2.

**RED:** no shared browse state machine exists; root and folder pages would duplicate list/pagination/actions.

**GREEN:** create `app/composables/useStorageBrowse.ts` per §6.2: reactive `items`/`breadcrumb`/`childCount`/`nextCursor`/`loading`/`loadingMore`/`error`/`noAccess`, `filterText`/`filteredItems`, `isSelecting`/`selectedIds`/`selectedCount`/`toggleSelect`/`clearSelection`, `load`/`loadMore`/`refresh`, and action methods (`createFolder`, `renameItem`, `moveItem`, `trashItem`, `deleteItem`, `bulkDelete`, `bulkMove`) that return the raw `Result` and `refresh()` on success. `forbidden` → `noAccess`.

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 12 [browse] [US1] [US9]: Add `StorageBrowser.vue`

**References:** REQ-09..REQ-10, REQ-19, §7.4.

**RED:** root/folder pages are shells; there is no browse UI.

**GREEN:** create `app/components/storage/StorageBrowser.vue` (props `{ ownerId, folderId? }`) per §7.4: breadcrumbs, toolbar (search, "New folder", "Upload", "Select"), grid of `ItemCard` over `displayItems`, "Load more" when `nextCursor`, `EmptyState` when empty. Folder click → `navigateTo('/storage/{owner}/{item_id}/')`; file click → open the viewer overlay (wire a local `viewerItemId`). Wire `filteredItems`, `load`/`loadMore`. Defer the not-yet-built dialogs (rename/move/confirm/upload/bulk) to their tasks — use placeholder buttons that no-op, to be connected in T15–T17/T20/T22.

**GREEN (root + folder pages):** update `[owner]/index.vue` and `[owner]/[item].vue` (trailing-slash branch) to render `StorageBrowser` instead of the placeholder.

**VERIFY:** `npx vue-tsc --noEmit`; `npm run generate`; manual (dev, stubbed or real): root + folder browse render, folder navigation works, search filters, load-more paginates.

**Checkpoint (Phase 3):** browse end-to-end (list, breadcrumb, thumbnails/fallback, search, pagination).

---

## Phase 4 — File viewer

### Task 13 [viewer] [P] [US2]: Rewrite `FileViewer.vue` (detail + `media_metadata`)

**References:** AC-07..AC-11, REQ-11, §7.3.

**RED:** `FileViewer.vue` uses `file_name` and the deleted `getFileMetadata`; it renders only image/size/created/dimensions/duration.

**GREEN:** rewrite to props `{ ownerId, itemId: string | null }` + emits `close`, `folderDetected(itemId)`. On open, call `useStorageAPI.getItem`. If `kind === 'FOLDER'`, emit `folderDetected`. Render image inline via `file_url` (loading/error states), else a download card; info panel renders the `media_metadata` fields by `type` (image dimensions/EXIF/GPS, audio duration/bitrate/sample_rate/artist/title/album, document page_count/author/title) plus name/size/type/created. Download via `file_url` (never persisted).

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 14 [viewer] [US2]: Wire the detail overlay in `[item].vue`

**References:** AC-11, REQ-06, EC-03, §5, §8.

**RED:** `[item].vue` no-slash branch is a placeholder; deep-linking a file/folder does nothing.

**GREEN:** in `[item].vue`, the no-trailing-slash branch renders `FileViewer` with `itemId = route.params.item`; on `folderDetected`, `navigateTo('/storage/{owner}/{item_id}/', { replace: true })`; on `close`, `navigateTo('/storage/{owner}/', { replace: true })`. The trailing-slash branch renders `StorageBrowser` (done in T12). Surfacing a backend `400` from browsing-a-file-with-trailing-slash as a friendly message is also handled here (EC-04).

**VERIFY:** `npx vue-tsc --noEmit`; manual: deep-link a file (viewer opens), deep-link a folder (redirects to slash form).

**Checkpoint (Phase 4):** file detail + metadata viewer works.

---

## Phase 5 — Folders, rename, move, delete, trash

### Task 15 [actions] [P] [US5] [US6] [US7]: Add `RenameDialog.vue` + `ConfirmDialog.vue`

**References:** AC-21..AC-25, §7.6.

**RED:** no rename/confirm dialogs exist; actions can't prompt the Principal.

**GREEN:** create both per §7.6: `RenameDialog` (props `{ isOpen, currentName }`, emits `save(name)`, `close`); `ConfirmDialog` (props `{ isOpen, title, message, confirmLabel, danger? }`, emits `confirm`, `close`). Use Nuxt UI `UModal`/`UInput`/`UButton`; keyboard-accessible.

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 16 [actions] [P] [US6] [US8]: Add `MoveDialog.vue` (folder picker)

**References:** AC-23, REQ-16, §7.5.

**RED:** no move destination picker exists.

**GREEN:** create `app/components/storage/MoveDialog.vue` per §7.5: drills into folders via `useStorageAPI.browseRoot`/`browseFolder` (filtering `kind === 'FOLDER'`), breadcrumb, "Move here" (destination is always an existing folder `item_id` — no "move to root"); excludes the item being moved; emits `select(parentId: string)`, `close`.

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 17 [actions] [US5] [US6] [US7]: Wire folder create / rename / move / delete / trash into `StorageBrowser`

**References:** AC-21..AC-28, REQ-16, REQ-17, §7.4.

**RED:** `StorageBrowser`'s action buttons no-op; no confirm/rename/move dialogs are connected.

**GREEN:** connect `StorageBrowser` to `useStorageBrowse` actions: "New folder" → `RenameDialog`-style input → `createFolder`; rename → `RenameDialog` → `renameItem`; move → `MoveDialog` → `moveItem`; delete → `ConfirmDialog` → `deleteItem` (on `code === 'FOLDER_NOT_EMPTY'`, show the dedicated "folder isn't empty" dialog instead of a generic error); trash → `ConfirmDialog` → `trashItem` (folder with `childCount > 0` uses the hide-children warning). Surface action errors from `Result.error`/`code`.

**VERIFY:** `npx vue-tsc --noEmit`; `npm run generate`; manual dev checks for each action + the 409 dialog.

---

### Task 18 [actions] [P] [US7]: Implement the trash page

**References:** AC-27, REQ-17, §8.

**RED:** `[owner]/trash.vue` is a shell.

**GREEN:** implement `trash.vue`: `getTrash` → flat list; per-row restore (`restoreItem`) and permanent delete (`deleteItem`, confirm); empty state via `EmptyState`; `next_cursor` "Load more" (or paginate) per §8.

**VERIFY:** `npx vue-tsc --noEmit`; `npm run generate`; manual: trash an item in browse, see it in trash, restore it, permanent-delete it.

**Checkpoint (Phase 5):** folder create, rename, move, delete (409-aware), trash/restore all work.

---

## Phase 6 — Timeline

### Task 19 [timeline] [P] [US3]: Implement the media timeline page

**References:** AC-12..AC-14, REQ-12, §8, §6.4.

**RED:** `[owner]/media.vue` is a shell.

**GREEN:** implement `media.vue`: `getTimeline` → `groupTimelineByDate` → date-grouped grid; infinite scroll on `nextCursor` (scroll sentinel appends the next page and re-groups); empty state via `EmptyState`. Thumbnails via `ItemCard` (icon fallback when `thumbnail_url` absent).

**VERIFY:** `npx vue-tsc --noEmit`; `npm run generate`; manual: timeline groups by capture date and appends on scroll.

**Checkpoint (Phase 6):** timeline works.

---

## Phase 7 — Multi-select bulk

### Task 20 [bulk] [US8]: Add `BulkActionBar.vue` + wire bulk delete/move

**References:** AC-29..AC-31, REQ-18, §7.4, §7.6.

**RED:** no multi-select or bulk UI; `bulkDelete`/`bulkMove` in `useStorageBrowse` are unused.

**GREEN:** create `BulkActionBar.vue` (props `{ count }`, emits `delete`, `move`, `cancel`). In `StorageBrowser`: "Select" toggles `isSelecting`; `ItemCard` checkboxes drive `toggleSelect`; the bar calls `bulkDelete`/`bulkMove` (move reuses `MoveDialog`); render per-item `results` (ok/failed + `error`) after completion and `refresh()`.

**VERIFY:** `npx vue-tsc --noEmit`; `npm run generate`; manual: multi-select delete/move with a non-empty folder showing "failed".

**Checkpoint (Phase 7):** bulk works with per-item results.

---

## Phase 8 — Upload

### Task 21 [upload] [P] [US4]: Add `useStorageUpload`

**References:** REQ-13..REQ-15, AC-15..AC-20, §6.3.

**RED:** no upload composable exists; uploads can't be initiated or progress-tracked.

**GREEN:** create `app/composables/useStorageUpload.ts` per §6.3: `putToS3(url, contentType, file, onProgress)` (XHR `upload.onprogress`; method PUT; `Content-Type` = intent value) and `createIntents(files)` (validate via `validateUploadName`/size/≤50, then `useStorageAPI.createUploads`, returning intents aligned to input order). No bytes transit the gateway.

**VERIFY:** `npx vue-tsc --noEmit`.

---

### Task 22 [upload] [US4]: Wire the upload UI into `StorageBrowser`

**References:** AC-15..AC-20, REQ-13..REQ-15, D8, §7.4.

**RED:** the Upload button/drop area no-op; no optimistic tile or polling.

**GREEN:** in `StorageBrowser`: Upload button (multi-file `<input>`) + page drop handler → collect `File[]` → `createIntents` (rejecting files with an undeterminable content type, AC-42) → per-file `putToS3` (progress into `pendingUploads`; a PUT failure — network or S3 `403` expired URL — marks the tile `error` with retry, AC-41) → optimistic tile in the grid → polling via a chained `setTimeout` with backoff (3→5→10 s, not `setInterval`) `refresh()` until the `item_id`s appear or 30 s; at 30 s mark leftover tiles `processing` with a manual refresh affordance (non-error); dedupe a tile once its `item_id` appears (no double render). Clear the timer on unmount/folder change; a poll failure restarts the poll without an error toast.

**VERIFY:** `npx vue-tsc --noEmit`; `npm run generate`; **manual dev (real backend)** — upload a small file, observe progress, optimistic tile, appearance ≤ ~5 s, thumbnail ≤ ~30 s (icon fallback until then); confirm the PUT targets S3 (not the gateway) in the Network tab.

**Checkpoint (Phase 8):** upload flow end-to-end.

---

## Phase 9 — Tests

### Task 23 [test]: Add Cypress storage specs with `cy.intercept` + fake token

**References:** D12, NFR-02, §10.

**RED:** no Cypress spec exercises storage; the feature is untested at the UI layer.

**GREEN:** add specs under `cypress/e2e/` per §10.1 (`storage-browse`, `storage-viewer`, `storage-timeline-trash`, `storage-actions`, `storage-errors`), using the fake-token helper (`onBeforeLoad` seeding `localStorage['id_token']`) and `cy.intercept` stubs. Assert UI behavior only — no real backend. Cover the new ACs: signed-URL expiry recovery (AC-38), owner-mismatch redirect with zero API calls (AC-39), timeline append dedupe/re-sort (AC-40), PUT-failure retry + tile dedupe (AC-41), content-type rejection (AC-42), and action-time 403 → no-access (AC-43). Include a guard that fails loudly if `getActingIdentity()` returns null (fake-token claim drift).

**VERIFY:** `npx tsc --noEmit -p cypress/tsconfig.json`; `npm run cypress` (Chromium) passes all storage specs plus the existing two.

**Checkpoint (Phase 9):** deterministic UI coverage in place.

---

### Task 24 [test]: Final type/build gates + manual dev checklist

**References:** NFR-02, SC-05..SC-07.

**RED:** n/a (final gate).

**GREEN:** run the full gate; record results. Execute the manual dev checklist: browse, viewer metadata, timeline, upload→visible→thumbnail, folders, rename/move, delete (409), trash/restore, bulk, 403/404/409 states, no-access for a non-entitled Principal.

**VERIFY:** `npx vue-tsc --noEmit`, `npx tsc --noEmit -p cypress/tsconfig.json`, `npm run build`, `npm run generate`, `npm run cypress` all green.

---

## Phase 10 — Documentation

### Task 25 [docs] [P]: Update website `CONTEXT.md`

**References:** REQ-DOCS-01, §11.

**GREEN:** rewrite the Storage section (§Storage, Storage Item, File Viewer, No-access state) to the v2 model (id-based URLs, `item_id`/`kind`, timeline, trash, upload; reference canonical Signed URL/Upload Intent terms). Preserve the existing glossary style and the no-access term.

**VERIFY:** read-back confirms no v1 wording (`/storage/{owner_id}/{path}`, path-derived ids) remains.

---

### Task 26 [docs] [P]: Update website `AGENTS.md`

**References:** REQ-DOCS-02, §11.

**GREEN:** update Directory Notes / Page Routing (nested `[owner]/...` routes) and Known Debt/Testing notes (Cypress fake-token technique, `npm run cypress` Chromium requirement, manual dev verification for real upload flows).

**VERIFY:** read-back matches the shipped behavior.

---

### Task 27 [docs] [P]: Update cross-domain `CONTEXT.md` / `TODO.md` if needed

**References:** REQ-DOCS-03, §11.

**GREEN:** verify the cross-domain Storage Service description is already v2-correct; touch `CONTEXT.md`/`TODO.md` only if a stale website-storage reference remains. Otherwise record "no change" in the implementation notes.

**VERIFY:** `git diff` in `from-the-hart-tech-website` and `From The Hart` root shows only intended doc changes.

---

## Cross-cutting verification (after all phases)

- `npx vue-tsc --noEmit` clean.
- `npm run build` clean; `npm run generate` emits the SPA fallback + prerendered home with **no** Storage leakage for Anonymous (`lucide:hard-drive` absent, Login/Sign Up present).
- `npx tsc --noEmit -p cypress/tsconfig.json` clean; `npm run cypress` green (existing 2 + new storage specs).
- `grep` proves zero v1 traces in `app/`: `storage/access`, `getStorageAccess`, `areStorageTokensValid`, `resource_id`, `is_folder`, `file_name`, `useStorageController`.
- `grep` proves no `signUrls`, no `NuxtImg` on signed storage URLs, and no `console.log`/`console.debug` in `app/composables/useStorage*.ts` or `app/components/storage/*.vue` (only the pre-existing `console.warn`/`console.error` error paths, if any).
- `git diff app/middleware/auth.global.ts` empty; `git diff package.json` empty (no new deps).
- Signed URLs/tokens never appear in prerendered HTML or `localStorage` writes (beyond the pre-existing `id_token`).

---

## Implementation notes (post-implementation record)

**Status:** all phases implemented. Automated gates green; real-backend manual checks remain outstanding (see the end of this section).

### Files

| Task | Files |
|---|---|
| T1–T5 | `app/types/common.ts`, `app/types/storage.ts` (rewritten), `app/composables/useStorageAPI.ts` (rewritten), `app/composables/useStorageController.ts` (deleted), `app/utils/storage.ts` |
| T6 | `app/composables/useStorageGuard.ts` |
| T7 | `app/pages/storage/index.vue`, `app/pages/storage/[owner]/{index,media,trash,[item]}.vue`, `app/components/storage/StorageSubnav.vue`, `app/pages/storage/[...path].vue` (deleted) |
| T8–T10 | `app/components/storage/{Breadcrumbs,ItemCard,EmptyState}.vue` |
| T11–T12 | `app/composables/useStorageBrowse.ts`, `app/components/storage/StorageBrowser.vue` |
| T13–T14 | `app/components/storage/FileViewer.vue`, `app/pages/storage/[owner]/[item].vue` |
| T15–T17 | `app/components/storage/{RenameDialog,ConfirmDialog,MoveDialog}.vue`, `StorageBrowser.vue` |
| T18–T19 | `app/pages/storage/[owner]/{trash,media}.vue` |
| T20 | `app/components/storage/BulkActionBar.vue`, `StorageBrowser.vue` |
| T21–T22 | `app/composables/useStorageUpload.ts`, `StorageBrowser.vue`, `ItemCard.vue` |
| T23 | `cypress/e2e/storage-{helpers,browse,viewer,timeline-trash,actions,errors,upload}.ts` |
| T25–T27 | website `CONTEXT.md`, website `AGENTS.md` |

### Verification actually performed

- `npx vue-tsc --noEmit` — clean.
- `npx tsc --noEmit -p cypress/tsconfig.json` — clean.
- `npm run build` — clean.
- `npm run generate` (deploy artifact) — clean; `.output/public` contains no Storage markup for Anonymous (`hard-drive`/`My Storage` absent; Login/Sign Up present).
- `npm run cypress` (Chromium) — 45/45 passing: 2 pre-existing specs + 7 storage specs (browse 6, viewer 6, timeline-trash 6, actions 11, errors 7, upload 4).
- `grep` sweep of `app/` — no `storage/access`, `getStorageAccess`, `areStorageTokensValid`, `resource_id`, `is_folder`, `file_name`, `useStorageController`, `signUrls`; no `NuxtImg` on storage surfaces; no `console.*` in `useStorage*.ts`, `components/storage/`, `pages/storage/`.
- `git diff app/middleware/auth.global.ts` and `git diff package.json` — empty (no new deps, guard untouched).

### Spec drift found during implementation

1. **`useStorageGuard.check(expectedOwner?)`** (design §6.1 had `check()`): an optional expected-owner argument folds AC-39's owner check into the guard instead of repeating it in four pages.
2. **`useStorageBrowse.refresh({ silent })`** (design §6.2 had `refresh()`): the upload poll must not surface transient refresh failures (AC-18/§6.3), so the silent flag lives on the composable rather than being worked around at the call site.
3. **Trailing-slash redirect needs `force: true`** (design §5 assumed a plain `navigateTo`): Vue Router treats `/x/y` and `/x/y/` as the *same* location and aborts the navigation as a duplicate, so `[item].vue` redirects a folder detail with `router.replace({ path, force: true })`. Without it, AC-11 silently does nothing.
4. **`pendingUploads` / `displayItems` live in `StorageBrowser`, not `useStorageBrowse`** (design §6.2 sketched them on the composable): the upload flow owns them per §6.3, and keeping them together avoids a two-way coupling between browse state and upload state.
5. **Extra utils:** `validateUploadSize` (AC-19) and `resolveContentType` (AC-42) were added to `app/utils/storage.ts` alongside the four helpers in design §6.4.
6. **`ItemCard` gained an actions dropdown** (emits `action: rename|move|trash|delete`) — design §7.4 said "context/`RenameDialog`" but did not define the trigger. It also emits `pendingAction: refresh|retry` so the tile can carry AC-18's manual refresh and AC-41's retry.
7. **Dialog error surfacing:** `ConfirmDialog` and `MoveDialog` take an `error`/`actionError` prop; without it a failed delete, trash or move (e.g. `400` move-into-self, AC-23) would fail silently.
8. **`child_count` cannot describe a child item** — the browse payload's `child_count` is the *browsed* folder's direct-child count, so the AC-28 hide-children warning is shown whenever the trashed item is a `FOLDER` and the browsed folder's `child_count > 0`. This is a contract limitation, not a client bug; a per-item `child_count` in the list payload would make it exact.
9. **Cypress deviations** (design §10.1): a sixth spec (`storage-upload.cy.ts`) was added to cover AC-15/16/17/41/42; the `**/storage/**` catch-all must `req.continue()` same-origin document requests or it intercepts the SPA routes themselves; Nuxt UI dialogs never release the body's `pointer-events: none` in Cypress 16's headless mode (no animation frames), so in-dialog clicks use `{ force: true }` scoped to `[role="dialog"]`; `cy.selectFile` needs `Cypress.Buffer` contents (a plain string is read as a path).
10. **`FileViewer` 403 handling** — originally rendered the no-access copy inline on a detail 403; superseded by the review pass below (it now emits `forbidden` and the pages render the full `StorageNoAccess`).

### Post-implementation review (best-practices pass)

A follow-up review against Vue 3.5 / Nuxt 4 / TypeScript / Tailwind / HTML conventions found and fixed:

1. **Poll-timer reset bug (real):** `startPolling()` preserved a stale `pollStartedAt` across cycles. A slow `PUT` finishing after the first 30 s window started a new poll whose very first `pollStep` saw `Date.now() - pollStartedAt >= 30_000` and immediately marked the freshly-uploaded tile "processing" — denying it its own indexing window. `startPolling()` now resets `pollStartedAt = Date.now()` every time it starts a fresh cycle.
2. **403 on a file deep-link now renders the full no-access state (AC-34):** `FileViewer` previously showed the no-access copy inside its own error box. It now emits `forbidden`, and the consuming pages (`[item].vue`, `StorageBrowser`, `media.vue`) flip their `noAccess` ref → `StorageNoAccess`. Added a Cypress case (`storage-errors.cy.ts`) for a 403 detail deep-link.
3. **`useTemplateRef` (Vue 3.5+) instead of `ref()` for template refs** (`fileInput`, timeline `sentinel`) — matches the `eslint-plugin-vue` `prefer-use-template-ref` rule; it is Nuxt-auto-imported.
4. **Non-null assertions removed** (`noUncheckedIndexedAccess` is on): `files[index]!` is now a guarded lookup; the poll backoff array + its `!`-indexed reads became an explicit `pollDelay(attempt)` helper.
5. **Empty-name validation:** folder create / rename now reject an empty input client-side before any request (was a guaranteed backend 400).
6. **`ItemCard` selection checkbox moved to the top-right**, so it cannot overlap the bottom progress/processing overlay when a pending tile is also selectable.

Confirmed-not-changed (with rationale):

- **Plain `fetch` in `useStorageAPI`** is correct here: the Storage routes are `prerender: false` and token-gated (client-only `localStorage`), so `useFetch`/`useAsyncData` would wrongly attempt SSR and payload injection. It also matches the existing `useProjectsAPI`/`useAuthAPI` convention.
- **`NuxtLink` in breadcrumbs/subnav** is idiomatic in Nuxt 4 (and the codebase already mixes `ULink` and `NuxtLink`); `ULink` is only Nuxt UI's styled sugar.
- **`ItemCard`'s local `PendingState` prop type** stays decoupled from `UploadEntry` — presentational components own their props.

### Outstanding human-only checks

These cannot be asserted against stubs and were **not** run in this session (no dev credentials available):

- Upload → S3 → indexed ≤ 5 s, thumbnail ≤ 30 s (icon fallback until then); confirm in the Network tab that the `PUT` targets the S3 host, not the gateway.
- The 30 s "still processing" transition (AC-18) and its manual refresh affordance — the poll is exercised, the timeout is not.
- Real signed-URL expiry after 6 h (AC-38 is covered only by a simulated 403 image load).
- Real `media_metadata` extraction (EXIF/GPS/audio tags/document pages) from the deployed dev backend.
- Video items rendering as download cards with a thumbnail when the backend produces one.

