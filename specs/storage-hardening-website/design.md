# Design: Storage Hardening — Website Integration

> **Status:** Draft — design phase.
> **Traces to:** `requirements.md` (this spec). Symbols referenced (`useStorageAPI`, `StorageBrowser`, `ItemCard`, `useAuthController`) are the current storage-v2-website names.

---

## 1. Architecture Overview

No new dependencies, no new services. Changes are confined to the website repo. The one structural change is extracting upload state + polling out of `StorageBrowser.vue` into a **module-scope singleton composable**, so a single 10-second polling job survives route changes across the storage pages.

```
layouts/default.vue
  └─ StorageUploadProvider (renderless; watches route.path → queue.setActive(...))

StorageBrowser.vue ──▶ useStorageUploadQueue (module-scope singleton)
                        ├─ pendingUploads: Ref<UploadEntry[]>
                        ├─ pendingFiles: Map<item_id, File>   (retry)
                        ├─ lastUploadedAt: Ref<number | null>
                        ├─ pollTimer (setInterval 10s)
                        ├─ enqueue / retry / refreshNow
                        └─ tick → useStorageAPI().browseRoot/browseFolder → reconcile

MoveDialog.vue ──▶ emits { move_to_root: true } | { parent_id }
useStorageBrowse ──▶ PATCH / bulk with move_to_root
trash.vue ──▶ useStorageAPI().purgeTrash (loop while truncated)
```

The polling job is **one** `setInterval`. It is started/stopped by the queue controller; the provider only tells it whether the current route is a storage page.

---

## 2. File Change Map

| File | Change |
|------|--------|
| `app/types/storage.ts` | Wire-shape updates (`WR-1…WR-4`) + `MoveTarget`, `PurgeData`, `StorageErrorCode` |
| `app/composables/useStorageAPI.ts` | + `purgeTrash`; `moveItem`/`bulkMove` take a `MoveTarget` |
| `app/composables/useStorageBrowse.ts` | `moveItem`/`bulkMove` build `move_to_root` vs `parent_id` bodies |
| `app/composables/useStorageUploadQueue.ts` | **new** — module-scope upload queue + polling controller |
| `app/composables/useStorageUpload.ts` | **delete** (absorbed into the queue composable) |
| `app/utils/storage.ts` | delete `CONTENT_TYPE_BY_EXTENSION`, `inferContentType`, `resolveContentType` |
| `app/components/storage/StorageUploadProvider.vue` | **new** — renderless route watcher |
| `app/layouts/default.vue` | mount `StorageUploadProvider` |
| `app/components/storage/StorageBrowser.vue` | consume the queue; drop local upload/polling state; trash 409 |
| `app/components/storage/ItemCard.vue` | thumbnail-led browse card |
| `app/components/storage/StorageTimelineGrid.vue` | **new** — thumbnail-only timeline grid |
| `app/pages/storage/[owner]/media.vue` | use `StorageTimelineGrid` |
| `app/pages/storage/[owner]/trash.vue` | empty-trash action + retention copy |
| `app/components/storage/MoveDialog.vue` | `/` root destination; target emit |
| `app/components/storage/FileViewer.vue` | `download_url` verbatim |
| `cypress/e2e/*` | fixture + spec updates (`TS-1…TS-5`) |

---

## 3. Type Design (`app/types/storage.ts`)

```typescript
export type ItemKind = 'FILE' | 'FOLDER'
export type ThumbnailState = 'PENDING' | 'READY' | 'NONE'
export type StorageErrorCode = 'FORBIDDEN' | 'FOLDER_NOT_EMPTY' | 'BAD_REQUEST' | 'NOT_FOUND' | 'UNAUTHORIZED'

export interface StorageItemSummary {
  item_id: string
  kind: ItemKind
  name: string
  size_bytes: number
  media_type: MediaType                 // "Folder" for folders; never absent
  content_type?: string                 // omitted for folders
  created_date: number
  sort_date: number
  thumbnail_state: ThumbnailState       // was thumbnail_ready
  thumbnail_url?: string                // only when READY
  file_url?: string                     // files only
  download_url?: string                 // files only
}

export interface StorageItemDetail {
  item_id: string
  owner_id: string
  parent_id: string
  kind: ItemKind
  name: string
  size_bytes: number
  media_type: MediaType
  content_type?: string                 // omitted for folders
  created_date: number
  sort_date: number
  trash: boolean
  thumbnail_state: ThumbnailState       // was thumbnail_ready
  media_metadata?: MediaMetadata
  thumbnail_url?: string
  file_url?: string
  download_url?: string
}

export interface UploadIntent {
  item_id: string
  upload_url: string
  content_type: string                  // NEW — normalized; echo on the PUT
  expires_at: number
}

export interface RenameRequest { name?: string; parent_id?: string; move_to_root?: boolean }
export interface BulkRequest { action: 'delete' | 'move'; items: string[]; parent_id?: string; move_to_root?: boolean }

export type MoveTarget = { move_to_root: true } | { parent_id: string }

export interface PurgeFailure { item_id: string; error: string }
export interface PurgeData { deleted: number; failed: PurgeFailure[]; truncated: boolean }
```

`Result<T>` (from `app/types/common.ts`) is `{ success: true; data: T } | { success: false; error: string; forbidden?: boolean; code?: string }`. `StorageErrorCode` documents the codes the website branches on; `Result.code` stays `string | undefined` because the server's set is open. Branching is by string equality (existing `submitDelete` precedent), not an exhaustive switch.

`MediaType`, `BreadcrumbEntry`, `BrowseData`, `TimelineData`, etc. are unchanged.

---

## 4. API Layer (`useStorageAPI.ts`)

- Add `purgeTrash(ownerId): Promise<Result<PurgeData>>` → `POST storage/{ownerId}/trash/purge` (path params use the same `encodeURIComponent` policy as the existing methods).
- Add `restoreTrash(ownerId): Promise<Result<RestoreData>>` → `POST storage/{ownerId}/trash/restore`. Same contract as purge: always 200, per-item `failed[]`, `truncated` means call again.
- `updateItem` already accepts `RenameRequest`; `bulk` accepts `BulkRequest`, whose `action` widens to `'delete' | 'move' | 'trash' | 'restore'` (BR-1/BR-2). Trash and restore ignore any target field, so the client never sends one.
- `fetchAPI` already maps `403` → `{ forbidden: true, code: 'FORBIDDEN' }` and strips the `{ data }` envelope; `purgeTrash` returns `PurgeData` directly.

---

## 5. Upload Queue & Polling Controller (`useStorageUploadQueue.ts`)

### 5.1 Module-scope state

```typescript
const pendingUploads = ref<UploadEntry[]>([])
const pendingFiles = new Map<string, File>()   // item_id → File (retry); non-reactive
const lastUploadedAt = ref<number | null>(null)
const active = ref(false)                      // route is a storage page
let pollTimer: ReturnType<typeof setInterval> | null = null
let ticking = false                            // re-entrancy guard (PL-15)
let api: ReturnType<typeof useStorageAPI> | null = null
```

`UploadEntry` (moved from `useStorageUpload.ts`) gains `owner_id` + `parent_id?`:

```typescript
interface UploadEntry {
  item_id: string
  owner_id: string
  parent_id?: string          // target folder; absent = library root
  name: string
  content_type: string        // normalized, from the intent response
  size: number
  progress: number
  status: 'uploading' | 'uploaded' | 'processing' | 'error'
  error?: string
}
```

`api` is **lazily initialized on the first `useStorageUploadQueue()` call** (always in a component `setup`), capturing `useRuntimeConfig()`-derived `baseUrl` and the auth controller **once**. The `setInterval` callback reuses `api` and never calls `useRuntimeConfig()`/`useNuxtApp()` itself — that would throw outside a component context.

### 5.2 Public surface

```typescript
export function useStorageUploadQueue() {
  // pendingUploads (readonly), pendingById, pendingFor(folderId?)
  // enqueue(ownerId, folderId | undefined, files: File[])
  // retry(itemId)
  // refreshNow()
  // setActive(onStorageRoute: boolean)   // called by the provider
  // tick()                               // exposed for tests/refreshNow
}
```

### 5.3 `enqueue(ownerId, folderId, files)`

1. Validate names/sizes (reuse `validateUploadName`/`validateUploadSize`); reject early on any problem (same UX as today). No MIME validation.
2. Build `POST /storage/uploads` requests with `content_type: file.type` **verbatim** (may be `""`).
3. `const intents = await api.createUploads(requests)`.
4. For each `(intent, file)`: push an `UploadEntry` with `content_type: intent.content_type`, `status: 'uploading'`, `progress: 0`; `pendingFiles.set(intent.item_id, file)`; `void putOne(intent, file, entry)`.
5. `ensurePolling()` (no-ops if off a storage page — see PL-14).

### 5.4 `putOne(intent, file, entry)`

XHR `PUT` to `intent.upload_url`, `Content-Type: intent.content_type` (the normalized value), body = the raw `File` (no `FormData`), `xhr.timeout = UPLOAD_PUT_TIMEOUT_MS`, progress via `xhr.upload.onprogress`. On `2xx`: `entry.status = 'uploaded'`, `lastUploadedAt.value = Date.now()`, `ensurePolling()`. On timeout/error/abort: `entry.status = 'error'` (403 → "Upload link expired — please retry."). If `intent.content_type` is falsy/absent: mark `error` ("Upload link invalid — please retry.") without issuing the PUT (UP-6).

### 5.5 Polling lifecycle

```
ensurePolling():
  if import.meta.client && active && hasLiveWork() && !pollTimer:
    pollTimer = setInterval(tick, 10_000)

stopPolling():
  clearInterval(pollTimer); pollTimer = null

hasLiveWork(): pendingUploads has any status 'uploading' | 'uploaded'

tick():
  if ticking: return                          // PL-15 re-entrancy
  ticking = true
  try:
    if !active or !hasLiveWork(): stopPolling(); return
    if lastUploadedAt is set and now - lastUploadedAt > 120_000:
      for each 'uploaded' entry → status = 'processing'
      stopPolling(); return
    if no entry is 'uploaded': return         // nothing can be indexed yet (skip reconcile only)
    reconcile()
    if !hasLiveWork(): stopPolling()
  finally:
    ticking = false

reconcile():
  targets = distinct (owner_id, parent_id) among 'uploaded' entries
  for each target: items = owner_browse(target)          // browseRoot or browseFolder
                    indexed = Set(items.map(i => i.item_id))
                    drop pending entries whose item_id ∈ indexed (and matching target)
```

Notes:
- The "no `uploaded` entry" branch **skips reconcile only** — the interval keeps ticking (PL-3: ticks from first intent). A hung PUT is bounded by the XHR timeout → `error` → `hasLiveWork()` false → stop on next tick (PL-13).
- `reconcile` removal is idempotent by `item_id`; the indexed item always wins over the pending tile (PL-6).
- Expiry flips only `uploaded` → `processing`; `uploading` entries are left to their in-flight XHR (a late completion resets `lastUploadedAt` and re-enters `ensurePolling` — the "new file resets the window" rule, generalized).

### 5.6 `setActive(onStorageRoute)`

Sets `active`; if true → `ensurePolling()`, else `stopPolling()`. Timer operations are guarded by `import.meta.client`. `active` assignment is idempotent, so the SSR-then-hydration double-fire of the provider watcher is a no-op.

### 5.7 `retry(itemId)` / `refreshNow()`

- `retry`: look up the `File`, remove the entry, re-validate name/size, re-run `enqueue` for that single file (a new intent + PUT; its completion resets the window via §5.4).
- `refreshNow`: call `tick()` directly (used by the tile's "Refresh" affordance).

---

## 6. Provider & Layout

`StorageUploadProvider.vue` is a renderless component (`<template />`) whose `<script setup>`:

```typescript
const route = useRoute()
const queue = useStorageUploadQueue()
watch(
  () => route.path,
  p => queue.setActive(p === '/storage' || p.startsWith('/storage/')),
  { immediate: true },
)
```

Mounted once in `layouts/default.vue` (next to `AuthReAuthenticatingModal`). The default layout persists across page navigation, so this watcher stays registered for the app lifetime; the interval itself lives in module scope, so it survives even a hypothetical remount. The watcher runs on SSR and again on hydration; `setActive` is `import.meta.client`-guarded and idempotent (M10 resolution).

---

## 7. StorageBrowser Integration

`StorageBrowser.vue` drops all local upload/polling machinery (`pendingUploads`, `pendingFiles`, `pendingById`, `startUpload`, `uploadOne`, `handlePendingAction`, `reconcile`, `startPolling`, `stopPolling`, `pollStep`, `POLL_*` constants) and consumes the queue:

- Selection bar gains **Select all ⇄ Clear** (`allVisibleSelected` = every *filtered* item selected, `toggleSelectAll` replaces the id set). It selects only what is loaded and filtered — paging stays lazy.
- `const queue = useStorageUploadQueue()`.
- `displayItems` = pending tiles for **this** folder (`queue.pendingFor(props.folderId)` mapped via `toSummary`) + filtered indexed items. **Dedup rule: the indexed item always wins** — a pending tile whose `item_id` is in the indexed list is not rendered (PL-6/M1).
- `toSummary(entry)` sets `thumbnail_state: 'PENDING'` and `content_type: entry.content_type` (the normalized value; the pending tile therefore shows the server's eventual type).
- `startUpload(files)` → `queue.enqueue(props.ownerId, props.folderId, files)`; `uploadError` from the enqueue `Result`.
- `handlePendingAction('retry', item)` → `queue.retry(item.item_id)`; `('refresh', …)` → `queue.refreshNow()`.
- Trash `409`: in `submitTrash`, on `result.code === 'FOLDER_NOT_EMPTY'`, set `notEmptyTarget` and clear `trashTarget` (mirroring `submitDelete`); the existing "This folder isn't empty" dialog is shared.
- `submitMove(target: MoveTarget)`: single → `moveItem(id, target)`, bulk → `bulkMove(ids, target)`.

`useStorageBrowse`:
- `runBulk(action, itemIds)` — the single path for every batch (`bulkDelete`, `bulkTrash`, `bulkMove`): splits the ids with `chunkForBulk` (`MAX_BULK_ITEMS = 25`, the service's request-shape limit in `app/utils/storage.ts`), awaits each `api.bulk` sequentially, merges `results`, then `clearSelection()` + `refresh()`. A failed batch returns the server's `Result` unchanged, so its error can be surfaced verbatim (BR-4).
- `moveItem(itemId, target: MoveTarget)` → `api.updateItem(ownerId, itemId, target.move_to_root ? { move_to_root: true } : { parent_id: target.parent_id })`.
- `bulkMove(itemIds, target: MoveTarget)` → `api.bulk({ action: 'move', items, ...(target.move_to_root ? { move_to_root: true } : { parent_id: target.parent_id }) })`.

---

## 8. Move Dialog

`MoveDialog.vue`:
- Breadcrumb root node renders `/` (replacing "My Storage"); `/` is **always the library root**, never the moving item's current parent. Clicking it resets the destination to root.
- At the root, the confirm button is **enabled** (no longer `:disabled="!destinationId"`).
- Emit `select: [target: MoveTarget]`: `{ move_to_root: true }` at root, `{ parent_id: destinationId }` inside a folder.
- The moving item is still excluded from the folder list (`excludeId`).
- No "already at root" guard (MV-5): the summary lacks `parent_id`; an already-root move is an idempotent server no-op.

---

## 9. Trash Page & Purge

`trash.vue`:
- Selection (BR-2): `isSelecting` / `selectedIds` mirroring browse — a "Select"/"Done" toggle, a per-row `input[type=checkbox]` labelled `Select {name}`, and an inline bar showing `N selected` with **Select all ⇄ Clear** (BR-5), **Restore** (`aria-label="Restore selected"`, so it is unambiguous next to "Restore all") and **Cancel**. No confirm dialog: restore is non-destructive and idempotent. `bulkRestore` also batches through `chunkForBulk` and merges the results.
- `bulkRestore()` → `api.bulk({ action: 'restore', items })`; render `results` **verbatim** in the page-level results panel (the same rows the bulk-delete path renders), drop the `ok` rows, clear the selection.
- "Restore all" (BR-3): same loop shape as "Empty trash" against `api.restoreTrash` (both share one `runTrashWideOperation(verb, step)` helper — purge and restore-all differ only in the endpoint and the count field), live `Restored N items…` while pending, page-level dismissible results panel, `MAX_TRASH_OPERATION_CALLS = 100`, reload on exit, partial results + `applyError` after the reload on a mid-loop non-200.
- Add an "Empty trash" `UButton` (danger, disabled when `items.length === 0 && nextCursor === null`). Idle-state gating: "Restore all" is disabled under the same condition as "Empty trash".
- Confirm dialog: title "Empty trash?", message "Permanently delete all items in trash? This cannot be undone.", destructive confirm label "Delete all".
- `emptyTrash()`:
  ```typescript
  const MAX_PURGE_CALLS = 100
  let deleted = 0; const failed: PurgeFailure[] = []
  for (let i = 0; i < MAX_PURGE_CALLS; i++) {
    const r = await api.purgeTrash(ownerId.value)
    if (!r.success) { break }                  // partial counts still surfaced (TR-6)
    deleted += r.data.deleted
    failed.push(...r.data.failed)
    if (!r.data.truncated) break
  }
  ```
  On **any** exit: show the page-level results panel (above the list) with the partial `deleted` count + `failed[]`; re-enable the button; re-`load()` the trash list. If the loop hit `MAX_PURGE_CALLS` (cap), append "Some items could not be deleted — try again." If a non-200 aborted the loop, surface that error via `applyError`. In-progress: button pending + live "Deleted N items…".
- Add retention copy under the subnav: "Items are permanently deleted 30 days after trashing."

---

## 10. Thumbnail UX

### 10.1 Browse card (`ItemCard.vue`)

Thumbnail-led layout:
- A full-width media area on top (`aspect-[4/3]` box). The thumbnail predicate is exactly `const showThumbnail = computed(() => !!item.thumbnail_url)` — no `media_type` condition (a `READY` video with a `thumbnail_url` renders it; otherwise the icon).
- Source (`imageSource`, TH-1): `thumbnail_url` whenever it exists → otherwise, for `kind === 'FILE' && media_type === 'Image'` with `thumbnail_state === 'NONE'`, the full-size `file_url` → otherwise nothing (type icon). `PENDING` deliberately *does not* fall back: a derivative is coming, so the card shows the icon and resolves on the next load. Non-images never take the `file_url` branch (a document's `file_url` must not go into an `<img>`).
- `showThumbnail` true → `<img :src="imageSource" class="object-cover" loading="lazy" decoding="async" @error=…>`. On `@error`, set a per-item `thumbnailFailed` flag and render the type-icon tile in the same box; **no automatic re-fetch** (TH-5).
- Folders and non-media files render a centred type icon (folder icon for `kind === 'FOLDER'`; media-type icon otherwise) in the same aspect box.
- Below: name (truncate), size (files), date. Selection checkbox + action menu unchanged. Pending/processing overlay unchanged.

### 10.2 Timeline grid (`StorageTimelineGrid.vue`, used by `media.vue`)

Justified image grid:
- Images render from **`file_url`**, not `thumbnail_url`: `src = file_url ?? thumbnail_url` for `kind === 'FILE' && media_type === 'Image'`, `thumbnail_url` otherwise. The service skips derivatives for sources ≤512 px on both edges (`thumbnail.rs` dimension gate), so a derivative-only grid shows permanent placeholders for exactly the images a lightbox is most likely to hold. Videos/audio/documents never get an `<img>` (a video's `file_url` must not be loaded into one).
- **Dimensions are measured, not fetched**: `@load` reads `naturalWidth/naturalHeight` into `item_id → ratio`. `ItemSummary` carries no dimensions (Assumption 5), so this is the only client-side source.
- Justified rows without a layout library, following Google Photos' rules (equal gutters, rows flush to the container, one height per row, ratios intact, under-filled final row at the standard height and left-aligned):
  - container: `flex flex-wrap items-start gap-0.5`, `container-type: inline-size`, and `--row-height: clamp(10rem, 17cqw, 15rem)` — a `clamp(10rem, 15vw, 15rem)` declaration precedes it as a fallback for engines without container queries (the later declaration wins where `cqw` parses).
  - tile: `flex: <ratio> 1 calc(var(--row-height) * <ratio>)` plus `aspect-ratio: <ratio>`. The **basis** encodes the target row height scaled by the ratio, so the browser packs as many tiles per line as fit at that height; **growth** is proportional to the ratio, so every tile on a line resolves to the *same* height while each keeps its own proportions.
  - the container's `::after` is a zero-basis filler with an enormous `flex-grow`. It absorbs an under-filled row's slack, so the final row keeps the target height and stays left-aligned instead of stretching a lone 4K photo across the page.
  - greedy packing (the browser decides where the line breaks) can land a row up to roughly +25 % over target; a true packer (Flickr's `targetRowHeightTolerance`) would balance the break, which is not worth the JS for a personal library.

  Regression to avoid: the first pass used `flex: <ratio> 1 0%`. With a zero basis every tile "fits" on one line, so a whole day group collapsed into a single row of slivers — the basis must encode the target height.

- Before measurement (or for a lazy image below the fold) a tile is a 1:1 box, then reflows to its real ratio once loaded. No name/size/date.
- Click → `viewerItemId = item_id`. Day headers (`groupTimelineByDate`) are preserved; empty state ("No photos or videos yet") is preserved; cursor/`next_cursor` pagination keeps working (the grid replaces only the per-group list, not the paging logic).

Accepted cost: tiles download full-size images. The cheap alternative — `thumbnail_url ?? file_url` — was rejected by the owner because timeline tiles should show the real file. Server-provided dimensions (upstream) would remove the measure-on-load reflow and are still out of scope.

---

## 11. Downloads (`FileViewer.vue`)

- Top-bar download button: guard on `detail?.download_url`; `download()` sets `link.href = detail.download_url` only; remove `link.download = name`; keep `target = '_blank'` (server sets `Content-Disposition: attachment`).
- Non-image fallback anchor: `<a :href="detail.download_url">` (drop the `download` attribute).
- The info-panel "Type" field keeps `detail.content_type || detail.media_type` (safe: folders never reach the viewer).

---

## 12. Error Handling

- Purge: per-item failures never fail the request; they accumulate in `failed[]`. A non-200 (403/401/…) aborts the loop but still surfaces partial counts + `failed[]` (TR-6). No token-refresh retry loop is introduced; a mid-loop auth failure stops the operation and the user restarts (the existing `fetchAPI` already maps 403 to `forbidden`).
- Trash `409 FOLDER_NOT_EMPTY`: dedicated dialog, item kept.
- Upload `403` on PUT: existing "Upload link expired" tile (unchanged). Missing `content_type` → error tile, no PUT (UP-6).
- `download_url` absent (signing failure): the download button hides (paired with `file_url` absence).

---

## 13. Design Rationale (NFR-5)

**Module-scope singleton vs provide/inject vs per-component.**
- *Options:* (a) module-scope refs (like `useAuthController`); (b) `provide`/`inject` a shared instance from a layout; (c) keep state in `StorageBrowser` and lift polling to the layout.
- *Rationale:* (a) survives route changes without a provider tree, matches the existing auth pattern, and is the least moving parts. (b) works but adds an injection ceremony for one consumer. (c) cannot survive `StorageBrowser` unmount. Chosen (a).
- *Consequences:* state is in-memory only — lost on full reload (accepted, Assumption 4).

**10s cadence / 2-minute window.**
- *Options:* backoff (3s→5s→10s) as today; fixed 10s; fixed 5s.
- *Rationale:* indexing SLO is "visible ≤ 5 s p95" upstream, but a 10s fixed cadence bounds polling to a single shared job with no per-file timers and is cheap for a personal library. The 2-minute window generously covers slow indexing (the sweeper/thumbnail pipeline is ≤ 30 s p95) without polling forever; anchoring it to the last PUT completion avoids timing out a slow multi-file batch mid-upload.
- *Consequences:* a file that takes >2 min to index after its PUT will be missed by the auto-poll and require a manual "Refresh" — acceptable, and visible via the `processing` tile.

---

## 14. Testing Strategy (Cypress)

- **Bulk trash / restore** (`storage-actions.cy.ts`, `storage-timeline-trash.cy.ts`): assert the exact `POST /storage/bulk` body (`action: "trash"` / `"restore"`), that per-item results render verbatim (including a `failed` "Folder is not empty" row), and that restore-all loops `truncated: true → false`, accumulating `restored`. Per BR-4 there is no client-side rule to test — a `409` inside a `200` is just a result row.
- **Fixtures** (`storage-helpers.ts`): `thumbnail_ready` → `thumbnail_state`; folder summaries omit `content_type`; file summaries add `download_url` where `file_url` is stubbed; intent stubs add `content_type`; `detailBody` derives `thumbnail_state` from `thumbnail_url` presence.
- **Upload** (`storage-upload.cy.ts`): intent body uses `File.type` verbatim (incl. `''`); PUT `Content-Type` equals the stubbed response `content_type` (`application/octet-stream` for non-allowlisted); missing `content_type` → error tile, no PUT; remove the "Cannot determine file type" case.
- **Polling** (`storage-upload.cy.ts` + `cy.clock()`): single 10s interval; tile dropped when its `item_id` appears in the browse listing (not gated on thumbnail); 2-min expiry flips `uploaded` → `processing`; new upload resets the window. Where real-clock determinism is impractical, assert the queue's observable transitions directly.
- **Move** (`storage-actions.cy.ts`): `/` at root emits `{ move_to_root: true }` (single + bulk); folder drill emits `{ parent_id }`; a folder-root `/` click from a deep path still means library root (H6).
- **Trash** (`storage-timeline-trash.cy.ts`): empty-trash loops a `truncated: true → false` stub and accumulates `deleted`; surfaces `failed[]`; mid-loop abort shows partial counts; trash `409` shows the dialog.
- **Type check**: `npx tsc --noEmit -p cypress/tsconfig.json` in verification (per website AGENTS).

---

## 15. Build & Rollout

- `npm run generate` (static build) must stay green; `.output/public` remains the only artifact.
- The website change is compatible with an already-deployed hardened Storage service. The upload intent `content_type` field is additive **but the website depends on it**: if the backend had not returned it, the website fails closed (UP-6) rather than PUTting with a mismatched type.
- Deploy order: storage service (already deployed) → this website change → verify `npm run generate` + Cypress green.

---

## 16. Definition of Done

All of: `npm run generate` green; `npx tsc --noEmit -p cypress/tsconfig.json` green; `npm run cypress` green; `grep` confirms `thumbnail_ready`, `CONTENT_TYPE_BY_EXTENSION`, `inferContentType`, `resolveContentType` are absent from `app/` and `cypress/`; every SC in requirements §5 spot-checked.
