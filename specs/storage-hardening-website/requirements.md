# Requirements: Storage Hardening — Website Integration

> **Status:** Draft — requirements phase.
> **Traces to:** `from-the-hart-storage/specs/storage-hardening/website-handover.md` (the authoritative delta) and the deployed backend contract (`from-the-hart-storage/src/handler/http/dto/*`). When prose and code disagree, the OpenAPI/Swagger UI and `Storage.postman_collection.json` win.
> **Predecessor:** `specs/storage-v2-website/` (implemented, green). This spec changes only what storage-hardening changed on the wire, plus two UX changes the owner asked for (thumbnail prominence, upload polling). It does **not** re-litigate storage-v2-website's locked decisions.

---

## 1. Summary

The Storage service shipped a hardening release. Four wire changes reach the website, one new endpoint, and two behaviour changes. The website must consume them, and — at the owner's request — this spec also covers two UX improvements that ride along: more prominent thumbnails in browse, a thumbnail-only timeline grid, and a reworked upload polling loop.

Seven areas:

1. **Wire consumption** — replace `thumbnail_ready` with `thumbnail_state`, make `content_type` optional (folders omit it), add `download_url` to both item shapes.
2. **Downloads** — use the service-derived `download_url` verbatim; stop building download links client-side.
3. **Move to root** — the move dialog's `/` (library root) becomes a valid destination via `move_to_root: true` (single and bulk).
4. **Trash** — a new "empty trash" purge action, a `409 FOLDER_NOT_EMPTY` dialog for trashing non-empty folders, removal of the obsolete "children are hidden" warning, and the 30-day retention copy.
5. **Upload content type** — send `File.type` verbatim in the intent request, echo the response's normalized `content_type` on the S3 PUT, and delete the client-side MIME map + "cannot determine type" rejection.
6. **Thumbnail UX** — prominent thumbnail-led cards in browse; a thumbnail-only, near-gutterless grid in the timeline.
7. **Upload polling** — replace the per-component backoff timer with one module-scope 10-second job with a 2-minute window that survives navigation across the storage pages.

---

## 2. Frozen Contract (storage-hardening delta)

Self-contained reference of the shapes the website now consumes. Everything else from storage-v2 is unchanged.

### 2.1 Wire shape changes

```typescript
// Both ItemSummary and ItemDetail:
//   REMOVED  thumbnail_ready: boolean
//   ADDED    thumbnail_state: "PENDING" | "READY" | "NONE"   (always present)
//   CHANGED  content_type: string → content_type?: string     (absent for folders)
//   ADDED    download_url?: string                            (files only; absent on signing failure)

// thumbnail_url remains: present only when thumbnail_state === "READY".
// file_url remains: present for files (paired with download_url — both or neither).
// media_type remains: "Image"|"Video"|"Audio"|"Document"|"Unknown" for files, "Folder" for folders
//   (it is never absent; folders are discriminated by kind, not by media_type).

// UploadIntentData (POST /storage/uploads response element) — NEW field:
{ item_id, upload_url, content_type, expires_at }
//   content_type is the NORMALIZED value the presigned PUT is signed against.
//   The client MUST send it verbatim as the PUT's Content-Type header.

// PATCH /storage/{owner_id}/{item_id} body — NEW field:
{ name?, parent_id?, move_to_root? }      // move_to_root: true ⟺ move to ROOT#{owner}
//   move_to_root: true is mutually exclusive with parent_id → 400 BAD_REQUEST.

// POST /storage/bulk (move) body — NEW field, batch-wide:
{ action: "move", items: [...], parent_id?, move_to_root? }

// POST /storage/bulk — NEW actions (same per-item results, both idempotent):
{ action: "trash",   items: [...] }     // trash/restore ignore any target field
{ action: "restore", items: [...] }

// POST /storage/{owner_id}/trash/restore — NEW endpoint:
{ data: { restored: number, failed: [{ item_id, error }], truncated: boolean } }
```

### 2.2 New endpoint

| Method & path | Purpose | Success |
|---|---|---|
| `POST /storage/{owner_id}/trash/purge` | Permanently empty the caller's trash | `{ data: { deleted, failed: [{ item_id, error }], truncated } }` |
| `POST /storage/{owner_id}/trash/restore` | Restore everything in the caller's trash | `{ data: { restored, failed: [{ item_id, error }], truncated } }` |

Purge semantics (verified against `service/file/trash.rs`):
- Always `200`; per-item failures land in `failed[]`, never fail the request.
- `deleted` and `failed` are **per-call** (not cumulative).
- Each call processes at most 3 pages (`PURGE_PAGE_BUDGET`, page size 100).
- `truncated: true` ⇒ the page budget was exhausted and more trashed items remain — **call again** until `truncated === false`.
- Idempotent; a concurrently-restored item survives and is skipped. Only 403 (owner mismatch) / 400 (malformed ids) are non-200.

### 2.3 Behaviour changes

- **Trashing a non-empty folder → `409 FOLDER_NOT_EMPTY`** (previously allowed).
- **Trash retention is exact 30 days**, enforced hourly; the website must show "deleted 30 days after trashing".

### 2.4 Existing API contract (assumed, from `app/types/common.ts` / `useStorageAPI.ts`)

```typescript
type Result<T> =
  | { success: true; data: T }
  | { success: false; error: string; forbidden?: boolean; code?: string }
```

- `code` is a free-form string on failure (the server may add codes). The website branches on a documented subset with **string equality** (the existing `submitDelete` precedent): `'FORBIDDEN'` (set by `fetchAPI` on HTTP 403), `'FOLDER_NOT_EMPTY'` (409), `'BAD_REQUEST'`, `'NOT_FOUND'`. A `StorageErrorCode` string-literal type documents these constants; `Result.code` itself stays `string | undefined` because the server's set is open.
- `useStorageAPI()` returns `{ browseRoot, browseFolder, getItem, getTimeline, getTrash, createUploads, createFolder, updateItem, deleteItem, trashItem, restoreItem, bulk, purgeTrash }`, each returning `Promise<Result<…>>`. `fetchAPI` strips the `{ data }` envelope and maps `403` → `{ forbidden: true, code: 'FORBIDDEN' }`.
- `applyError(message, isForbidden)` (used by trash/timeline pages) sets the no-access state when `isForbidden`, else sets a page-level error.

---

## 3. Functional Requirements

### 3.1 Wire consumption (`WR`)

- **WR-1** — `StorageItemSummary` and `StorageItemDetail` in `app/types/storage.ts` gain `thumbnail_state: ThumbnailState` (new `type ThumbnailState = 'PENDING' | 'READY' | 'NONE'`), drop `thumbnail_ready`, and change `content_type` to `content_type?: string`. `media_type` is unchanged and always present (`"Folder"` for folders).
- **WR-2** — Both shapes gain `download_url?: string`.
- **WR-3** — `UploadIntent` gains `content_type: string`. `RenameRequest` and `BulkRequest` each gain `move_to_root?: boolean`. New `MoveTarget`, `PurgeData`/`PurgeFailure`, and a `StorageErrorCode` string-literal type for the known error codes.
- **WR-4** — The `kind` discriminator (`"FILE" | "FOLDER"`) is the only test for folder-vs-file; no code may branch on the presence of `content_type`.

### 3.2 Downloads (`DL`)

- **DL-1** — `FileViewer` uses `detail.download_url` verbatim for downloads. The top-bar download button sets `href = download_url` (no `download` attribute, no `link.download = name`), and the non-image fallback anchor becomes `<a :href="download_url">` (no `download` attribute).
- **DL-2** — No download link is ever assembled client-side from `file_url`. `file_url` remains for inline rendering only (image `src`, and the expiry retry comparison).
- **DL-3** — Filename correctness (Unicode/spaces) is a **server-side** guarantee: the website's only responsibility is to use `download_url` exactly as returned. The website cannot and does not verify the `Content-Disposition` value.

### 3.3 Move to root (`MV`)

- **MV-1** — The move dialog's library root is a valid destination, represented as `/`. The breadcrumb's `/` node **always** means the library root (`ROOT#{owner_id}`), never the moving item's current parent; clicking it resets the destination to root. At root the confirm button is enabled and emits `{ move_to_root: true }`; inside a folder it emits `{ parent_id: folderId }`. The dialog never shows a "Move to root" labelled button.
- **MV-2** — `useStorageBrowse` gains a single move entry point that accepts a target union (`{ move_to_root: true } | { parent_id: string }`) and builds the correct `PATCH` body; bulk move builds the equivalent batch-wide `POST /storage/bulk` body.
- **MV-3** — `move_to_root: true` is never combined with `parent_id` — the union makes the pair unrepresentable at the type level (verified by `tsc --noEmit`; no runtime test is possible or needed).
- **MV-4** — The stale comment "The library root is synthetic … cannot be a PATCH target" is removed.
- **MV-5** — Selecting `/` for an item **already at the library root** is not specially guarded: `ItemSummary` carries no `parent_id`, so the client cannot know. It issues `{ move_to_root: true }`, which the server treats as an idempotent no-op (`200`). This is accepted.

### 3.4 Trash (`TR`)

- **TR-1** — The trash page gains an "Empty trash" action (button + confirm dialog). The dialog copy states irreversibility: title "Empty trash?", message "Permanently delete all items in trash? This cannot be undone.", destructive confirm label "Delete all". (A precise count is not shown — the loaded page count understates the total.) On confirm it calls `POST /storage/{owner_id}/trash/purge` in a loop while `truncated === true`, accumulating `deleted` and appending `failed` across calls, with a defensive iteration cap (no infinite loop on a pathological server response).
- **TR-2** — During the purge loop the confirm button shows an in-progress state and a live "Deleted N items…" count; on completion a dismissible results panel lists per-item failures. The panel is **page-level** (above the trash list) and persists until dismissed or navigation.
- **TR-3** — `trashItem` in `StorageBrowser` handles `409 FOLDER_NOT_EMPTY` with the same dedicated "This folder isn't empty" dialog used by hard delete; the item stays in place.
- **TR-4** — The obsolete "children are hidden until you restore it" warning (and its `trashDetails` plumbing) is removed.
- **TR-5** — The trash page shows the copy "Items are permanently deleted 30 days after trashing" (under the subnav).
- **TR-6** — On a **non-200 mid-loop** (e.g. `403`/`401`): surface the partial `deleted` count and accumulated `failed[]` in the results panel, reload the trash list, and re-enable the button. On hitting the iteration cap: show the results panel + "Some items could not be deleted — try again.", re-enable the button, and reload the list.

### 3.4a Bulk trash & restore (`BR`) — added after the handover gained the batch actions

- **BR-1** — Bulk **trash** from browse: the selection bar gains a "Trash" action; confirming `"N selected items will be moved to trash."` issues `POST /storage/bulk { action: "trash", items }` and renders the returned per-item `results` **verbatim** in the existing bulk-results panel. Items reported `ok` are removed from the listing; `failed` rows keep their server `error` string.
- **BR-2** — Bulk **restore** on the trash page: the trash list gains the same selection affordance as browse (per-row checkbox + "Select"/"Done"), and a "Restore" action issues `POST /storage/bulk { action: "restore", items }`, rendering `results` verbatim. No confirmation dialog: restore is non-destructive and idempotent.
- **BR-3** — **Restore all** on the trash page: a "Restore all" action calls `POST /storage/{owner_id}/trash/restore` in a loop while `truncated === true`, accumulating `restored` and appending `failed[]`, exactly like "Empty trash" (same live "Restored N items…" count, page-level dismissible results panel, defensive iteration cap, reload on exit, partial results + error on a non-200 mid-loop).
- **BR-4** — **The storage domain owns every business rule.** The website MUST NOT pre-validate or re-derive idempotency, the empty-folder `409`, or any page bound (the trash page budget). It sends the request and renders `results` / `failed[]` as received — including a `409 FOLDER_NOT_EMPTY` arriving as a per-item `failed` row inside a `200`.
- **BR-5** — Selection mode offers **Select all**, toggling to **Clear**. It selects every item currently *visible*: the browse filter is respected and only already-loaded pages are selected — never an implicit "everything in the folder". `POST /storage/bulk` accepts at most 25 ids (a **request-shape** limit, not a business rule), so a larger selection is split into sequential batches whose `results` are merged; a failed batch surfaces the server's error. Per-item decisions remain entirely server-side (BR-4).

### 3.5 Upload content type (`UP`)

- **UP-1** — `POST /storage/uploads` sends each file's `File.type` **verbatim** in `content_type` — including an empty string. No client-side MIME inference, no allowlist, no normalization.
- **UP-2** — The S3 PUT sends the **response's** `upload.content_type` as the `Content-Type` header (never `File.type`, never a locally-derived value). The PUT body is the **raw `File`** (no `FormData`); progress via `XMLHttpRequest.upload.onprogress`.
- **UP-3** — The "Cannot determine file type" rejection is removed. A file with an empty/unknown `File.type` uploads and is stored/served as `application/octet-stream` (the server's rule).
- **UP-4** — `CONTENT_TYPE_BY_EXTENSION`, `inferContentType`, and `resolveContentType` in `app/utils/storage.ts` are deleted; no code path derives a content type client-side anymore.
- **UP-5** — `UploadEntry.content_type` is populated from the intent response's normalized `content_type` (so the tile's summary and the PUT header use the same value).
- **UP-6** — If an intent response is missing `content_type` (a non-hardened backend), the website **fails closed**: it does not PUT with an undefined type; it marks the entry `error` ("Upload link invalid — please retry.").

### 3.6 Thumbnail UX (`TH`)

- **TH-1** — `thumbnail_url` (present only when `READY`) is preferred wherever it exists; a `READY` item whose `thumbnail_url` is absent (server ahead of type) renders the type icon, never a broken image. `PENDING` renders the type icon and resolves on the next load. `NONE` means no derivative will **ever** exist, so an **image** item falls back to its full-size `file_url` (same service rule as TH-3: sources ≤512 px on both edges are never derived); a non-image item still renders the type icon. `PENDING` and `NONE` therefore differ in browse only when a full-size image is available.
- **TH-2** — Browse cards become thumbnail-led: a large image area on top (fixed aspect box, `object-cover`) for images (and videos when they have a thumbnail), a same-size type-icon tile for folders and non-media files, with name + size + date beneath.
- **TH-3** — The timeline is a **justified photo grid following Google Photos' rules** (baseline): ~2px gutters; every row flush with the container edges; one shared height per row; every image at its **real aspect ratio**, never cropped; consecutive rows may differ slightly in height; and an under-filled final row left-aligned at the **standard row height** — a lone 4K panorama must not stretch across the viewport. Row height is a container-relative token (~200–230 px on a 1280 px grid), not a per-image size. No name/size/date on the tile; click opens the viewer. Tiles load **`file_url` (the full-size image), not `thumbnail_url`** — the service skips derivatives for sources ≤512 px on both edges, so a derivative-only grid would show permanent placeholders for those. Day headers are preserved. Timeline pagination (cursor/`next_cursor`) continues to work with the grid.
- **TH-4** — In the timeline, an item with no renderable image source (a video — which never gets a thumbnail in this release — audio, a document, or a failed signed URL) renders a neutral placeholder tile (type icon) at the default square ratio. The empty-timeline state ("No photos or videos yet") is preserved.
- **TH-5** — On `<img @error>` (expired signed URL), a browse or timeline tile sets a per-item `thumbnailFailed` flag and renders the type-icon tile in the same box. No automatic re-fetch of the thumbnail.
- **TH-6** — Browse/timeline thumbnails use `loading="lazy"` (with eager above-the-fold tiles where straightforward) to avoid fetching every thumbnail in a large folder up front.

### 3.7 Upload polling (`PL`)

One polling job for all pending uploads, ticking every 10s, with a 2-minute window measured from the last completed PUT, surviving navigation across the storage pages.

- **PL-1** — Upload state (`pendingUploads` + the retry `File` map + per-entry `ownerId`/`parentId`) lives in a **module-scope singleton composable** (mirroring `useAuthController`'s module-level `ref`), so it survives route changes within the SPA session. A full page reload clears it (accepted: an already-PUT object still indexes server-side and appears on the next browse).
- **PL-2** — Exactly one interval (`setInterval`, 10s) exists at any time. No per-file timers, no per-component timers.
- **PL-3** — The interval starts the moment the first upload-intent response arrives (queue becomes non-empty) **and** the current route is a storage page (`path === '/storage' || path.startsWith('/storage/')`). It is started/stopped by watching `route.path`.
- **PL-4** — The 2-minute expiry window is anchored to `lastUploadedAt` — the most recent time any pending upload's PUT transitioned to `uploaded`. While no PUT has completed, ticks run but the expiry check is skipped. Every subsequent PUT completion updates `lastUploadedAt`, restarting the window.
- **PL-5** — Each tick: for each distinct target folder among pending uploads (typically one), fetch that folder's listing and reconcile — drop any pending entry whose `item_id` now appears. If the queue empties, stop the interval.
- **PL-6** — "Processed" means the `item_id` appears in its target folder's listing (INTENT consumed → ITEM indexed). **Thumbnail state is irrelevant**: a tile is dropped as soon as the item is listed, even if its thumbnail is still `PENDING`. When a pending `item_id` collides with an indexed item, the **indexed item always wins** — the pending tile is not rendered.
- **PL-7** — The interval stops when the queue empties, when the 2-minute window expires, or when the route leaves a storage page. It resumes on re-entry if the queue is non-empty.
- **PL-8** — When the window expires with entries still unlisted, those `uploaded` entries transition to `processing` (kept with the existing manual "Refresh" affordance); polling stops.
- **PL-9** — Pending tiles render only in the `StorageBrowser` of their target folder (matched by `parentId`/root). Pending uploads targeting other folders are not surfaced anywhere except their exact target folder.
- **PL-10** — Retry is preserved: a retry re-PUTs from the stored `File`, and that PUT's completion resets `lastUploadedAt`. Retry re-validates name/size.
- **PL-11** — Manual "Refresh" on a `processing` tile triggers an immediate reconcile tick.
- **PL-12** — The current backoff polling (3s→5s→10s, 30s window) in `StorageBrowser.vue` is removed in favour of PL-1…PL-11.
- **PL-13** — A hung PUT is bounded by an `XMLHttpRequest` timeout (constant `UPLOAD_PUT_TIMEOUT_MS`); on timeout/error/abort the entry becomes `error`, so `hasLiveWork()` goes false and the interval stops on the next tick.
- **PL-14** — If `enqueue`'s intent response arrives while the route is **off** a storage page (`active === false`), polling is deferred until the next `active` transition to true; the upload stays in `pendingUploads` meanwhile.
- **PL-15** — `tick` is re-entrancy-guarded (`if (ticking) return`); concurrent ticks are also safe because entry removal is idempotent by `item_id`.

### 3.8 Tests (`TS`)

- **TS-1** — Cypress fixtures (`storage-helpers.ts`) replace `thumbnail_ready` with `thumbnail_state`, omit `content_type` for folders, and add `download_url` where a file is stubbed with a `file_url`.
- **TS-2** — Upload specs assert the intent request sends `File.type` verbatim (including empty), and the PUT uses the response's `content_type` (a non-allowlisted type → `application/octet-stream`); a missing `content_type` fails closed.
- **TS-3** — New specs cover: move-to-root (`/` → `{ move_to_root: true }` for single and bulk), empty-trash (loop-until-`truncated:false`, failure summary, mid-loop abort, cap), and trash `409 FOLDER_NOT_EMPTY`.
- **TS-4** — The obsolete "children are hidden" trash-warning specs are removed/replaced.
- **TS-5** — Polling specs assert the single-job lifecycle: ticks every 10s, window starts on last PUT completion, reset on a new upload, stop on leaving `/storage/**`, resume on return (or, where a real clock is impractical, assert the state-machine transitions that encode those rules).

---

## 4. Non-Functional Requirements

- **NFR-1** — `npm run generate` (the static build) stays green; the production artifact is `.output/public`.
- **NFR-2** — No new runtime dependencies.
- **NFR-3** — The polling job is O(1) HTTP per tick per distinct target folder (not O(files)).
- **NFR-4** — Unknown additive fields in responses are tolerated (types may lag the wire; rendering must not break on them).
- **NFR-5** — The 2-minute window and 10s cadence are constants in one place, documented with their reason (see design §"Design rationale").
- **NFR-6** — Thumbnails in browse/timeline are lazy-loaded (`loading="lazy"`); a large folder's first paint must not fetch every thumbnail up front.
- **NFR-7** — The empty-trash loop must stay responsive: the count updates live and the loop terminates without a runaway condition; the operation degrades to a re-runnable state on abort (TR-6) rather than a stuck spinner.

---

## 5. Success Criteria (Given/When/Then)

- **SC-1** — Given the repo, when `npm run generate` and `grep -rn thumbnail_ready app/ cypress/` run, then the build passes and `thumbnail_ready` is absent; `thumbnail_state` is typed and consumed.
- **SC-2** — Given a folder summary/detail stub **without** `content_type`, when browse/detail renders, then it discriminates by `kind` and shows no type label. Given a file stub **with** `content_type`, it is shown.
- **SC-3** — Given a file whose `download_url` is stubbed, when the viewer's download affordance is exercised, then its `href` equals the stubbed `download_url` and no `download` attribute is set. (The actual filename is a server-side guarantee — DL-3.)
- **SC-4** — Given the move dialog at `/`, when confirmed, then it emits `{ move_to_root: true }`; inside a folder it emits `{ parent_id }`. The two are never combined — enforced by the `MoveTarget` union and verified by `tsc --noEmit`.
- **SC-5** — Given a trash stub returning `truncated: true` then `false`, when "Empty trash" is confirmed, then the loop issues calls until `truncated === false`, accumulates `deleted`, surfaces `failed[]`, and terminates (no runaway).
- **SC-6** — Given a trash of a non-empty folder returning `409`, when trashed, then the "This folder isn't empty" dialog shows and the item stays. Given an empty folder/file, trash succeeds without the old "hidden children" copy.
- **SC-7** — Given an upload, when intents are created, then the request body sends `File.type` verbatim (incl. `''`); the PUT sends the response's `content_type`; `.txt`/`.svg`/`.zip` and empty-type files all upload (no 403, no client rejection); a missing `content_type` fails closed.
- **SC-8** — Given the repo, when `grep` runs, then `CONTENT_TYPE_BY_EXTENSION` / `inferContentType` / `resolveContentType` are absent.
- **SC-9** — Given browse and timeline data, when rendered, then browse cards are thumbnail-led and the timeline is a thumbnail-only grid with ~2px gutters, preserved day headers, working pagination, and placeholder tiles for videos.
- **SC-10** — Given pending uploads, when the app runs, then there is exactly one 10s interval; it starts on the first intent, stops on empty/expiry/leaving storage, resumes on return, and drops a tile when the item is listed (not when its thumbnail is ready).
- **SC-11** — Given the full change, when `npm run generate`, `npm run cypress`, and `npx tsc --noEmit -p cypress/tsconfig.json` run, then all three pass.
- **SC-12** — Given selected browse items, when "Trash" is confirmed, then one `POST /storage/bulk` with `action: "trash"` is sent and every returned row (ok or failed) is shown verbatim; no client-side folder check is performed.
- **SC-13** — Given selected trashed items, when "Restore" is confirmed, then one `POST /storage/bulk` with `action: "restore"` is sent and the restored rows leave the list.
- **SC-14** — Given a trash stub returning `truncated: true` then `false`, when "Restore all" runs, then it issues calls until `truncated === false`, accumulates `restored`, surfaces `failed[]`, and terminates.
- **SC-15** — Given a page of 27 items, when "Select all" then a bulk action is confirmed, then two `POST /storage/bulk` requests are sent (25 + 2), every id appears exactly once, and the toggle reads "Clear" while everything is selected.

---

## 6. Assumptions

1. The deployed Storage service matches the handover + the read code (upload intent returns `content_type`; purge returns `truncated`; `thumbnail_state` is always present; `content_type` omitted for folders; folders carry `media_type: "Folder"` and `thumbnail_state: "NONE"`).
2. The acting owner's uploads all target the current owner; per-entry `ownerId` is still stored for the polling tick's API calls.
3. Video thumbnails remain upstream-out-of-scope, so videos always render placeholder tiles in the timeline.
4. A full page reload dropping in-memory upload state is acceptable (no persistence layer for pending uploads). No cross-tab or cross-reload persistence is provided.
5. ~~The timeline's square `object-cover` grid is an accepted approximation…~~ **Superseded (owner request).** The timeline now measures each image's aspect ratio client-side from `file_url` on load and lays out justified rows, because `ItemSummary` carries no dimensions and the service never makes a derivative for sources ≤512 px. Accepted costs: tiles download full-size images, and a first paint shows square placeholders that reflow once each image is measured. Server-provided dimensions (which would remove the reflow) remain out of scope.

---

## 7. Glossary

| Term | Meaning here |
|------|--------------|
| **normalized content type** | The value the Storage service computes (allowlist or `application/octet-stream`) and signs the presigned PUT against. |
| **target folder** | The folder an upload is destined for (its `parent_id`, or the library root). |
| **processed** | An upload whose INTENT has been consumed and whose ITEM appears in its target folder's listing. |
| **`lastUploadedAt`** | The most recent time any pending upload's PUT completed; anchors the 2-minute polling window. |
| **storage pages** | Any route whose path is exactly `/storage` or starts with `/storage/`. |

---

## 8. Out of scope (explicit)

- Server-provided image dimensions on `ItemSummary` (would remove the timeline's measure-on-load reflow).
- Video thumbnails / poster frames (upstream, needs `ffmpeg`).
- Per-row "days until permanent deletion" trash annotations.
- Persisting upload state across full page reloads or tabs (localStorage/IndexedDB).
- Any change to the Storage service itself.

---

## 9. Revisions

| Date | Change |
|---|---|
| Session 1 | Initial implementation of §3.1–3.8. |
| Session 1 (post-review) | **TH-3/TH-4 revised, pass 1**: the timeline is no longer a square `object-cover` grid. Tiles load the full-size `file_url` and are laid out at each image's measured aspect ratio — small images (≤512 px, which the service never derives a thumbnail for) were permanent placeholders, and square cells cropped. Supersedes Assumption 5. |
| Session 1 (post-review) | **TH-3 revised, pass 2** (Google Photos as the baseline): pass 1 laid every group out on a single line (zero-basis flex items) and let a lone photo stretch. Rows must now be flush with the container, share one height each, and keep the final row at the standard row height. Also pinned by geometry assertions in `storage-timeline-trash.cy.ts`. |
| Session 1 (post-review) | **TH-1 revised**: browse cards fall back to the full-size `file_url` for image items whose `thumbnail_state` is `NONE` — otherwise every source ≤512 px showed a permanent type icon. `PENDING` still shows the icon and waits for its derivative. |
| Session 1 (post-review) | **New BR-5 + SC-15**: selection gains "Select all"/"Clear"; a selection larger than the service's 25-id request shape is batched client-side (results merged), which is why BR-4 now scopes "do not mirror" to business rules and page bounds only. |
| Session 1 (post-review) | **New §3.4a (BR-1…BR-4)**: the service added `action: "trash" \| "restore"` on `POST /storage/bulk` and `POST /storage/{owner_id}/trash/restore`. Bulk trash (browse), bulk restore (trash page) and restore-all are now required; BR-4 forbids mirroring any storage rule client-side. |
