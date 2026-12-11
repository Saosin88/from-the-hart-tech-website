# Requirements: Storage v2 — Website Integration

> **Status:** Draft — requirements phase.
> **Traces to:** `~/Desktop/storage-v2-website-handover.md` (owner handover) and the frozen backend contract in `from-the-hart-storage/specs/storage-v2/design.md` §5 (plus the live `GET /storage/documentation/openapi.json`).
> **Predecessor:** `specs/archive/entitlements-and-session-sync/` (whose entitlement gating, `canUseStorage()`, and no-access state remain in force and are **not** re-litigated here).

---

## 1. Summary

Storage v2 changed the Storage domain's wire contract end to end: stable UUID `item_id`s instead of path-derived ids, `kind: "FILE" | "FOLDER"` instead of `resource_id`/`is_folder`, per-file signed URLs instead of a directory cookie, and a full CRUD surface (upload, folders, rename/move, delete, trash/restore, media timeline, bulk, batch-sign). The website still runs the old path/cookie-based browser, which is now broken against the deployed backend.

This spec replaces the website's Storage browser with a v2 client:

- **ID-based routing** that mirrors the backend URL scheme (root / folder / detail / media / trash).
- **Browse** driven by the API's `breadcrumb` (names no longer live in the URL), with thumbnails on cards (icon fallback) and `next_cursor` pagination.
- **File viewer** that fetches the item detail endpoint and renders `media_metadata` (image / audio / document).
- **Media timeline** (flat, date-grouped, infinite scroll) and a **trash** page.
- **Upload** via upload-intent → presigned S3 `PUT` (direct to S3, XHR progress) → optimistic tile → refresh.
- **Folder create**, **rename/move** (no drag-and-drop), **delete**, **trash/restore**, and **multi-select bulk** delete/move with per-item results.
- **Client-side search/filter** over the loaded page.
- **Deletion of every trace of the v1 cookie/`/storage/access` client logic.**

The existing entitlement UX (`canUseStorage()`, the no-access state, the 403→`forbidden` signal, the untouched Route Guard) is preserved and extended to the new error envelope (notably: `404` is "not found", never "forbidden", and `409 FOLDER_NOT_EMPTY` gets a dedicated dialog).

---

## 2. Frozen Contract (source of truth)

The backend is deployed and is the authority. This section is a self-contained reference so the spec is readable without cross-repo lookups.

### 2.1 Endpoints

| Method & path | Purpose | Success |
|---|---|---|
| `GET /storage/{owner_id}` and `/{owner_id}/` | Browse library root | `{ data: { breadcrumb, items, next_cursor, child_count } }` |
| `GET /storage/{owner_id}/{item_id}` | Item detail (full metadata + signed URLs) | `{ data: { ...detail } }` |
| `GET /storage/{owner_id}/{item_id}/` | Browse one folder | same as root browse |
| `GET /storage/{owner_id}/media` | Media timeline (images+videos, newest-first) | `{ data: { items, next_cursor } }` |
| `GET /storage/{owner_id}/trash` | Trash list (newest-deleted-first) | `{ data: { items, next_cursor } }` |
| `POST /storage/uploads` | Create upload intents → presigned PUT URLs | `{ data: { uploads: [{ item_id, upload_url, expires_at }] } }` |
| `POST /storage/folders` | Create folder | `{ data: { ...item } }` |
| `PATCH /storage/{owner_id}/{item_id}` | Rename / move (metadata-only) | `{ data: { ...item } }` |
| `DELETE /storage/{owner_id}/{item_id}` | Hard delete (file or empty folder) | `204` (no body) |
| `POST /storage/{owner_id}/{item_id}/trash` | Soft delete | `{ data: { ...item } }` |
| `POST /storage/{owner_id}/{item_id}/restore` | Restore from trash | `{ data: { ...item } }` |
| `POST /storage/bulk` | Bulk delete/move (≤ 25 items) | `{ data: { results: [{ item_id, status, error? }] } }` |
| `POST /storage/signed-urls` | Batch-sign URLs (≤ 100 items) — **deferred, not built by this spec** | `{ data: { urls: [{ item_id, thumbnail, url, expires_at }] } }` |

### 2.2 Wire shapes (the subset the website consumes)

```typescript
// List-level item (browse / timeline / trash)
{ item_id, kind: "FILE"|"FOLDER", name, size_bytes, media_type /* "Image"|"Video"|"Audio"|"Document"|"Unknown"|"Folder" */,
  content_type, created_date /* ms */, sort_date /* ms */,
  thumbnail_url?, file_url? }          // files only; thumbnail_url only when thumbnail_ready

// Breadcrumb entry (root-first, excluding the library root itself)
{ item_id, name }

// Detail (adds): owner_id, parent_id, trash, thumbnail_ready, media_metadata
// media_metadata is a discriminated union on `type`:
//   image    { type:"image", width, height, exif:{…}, gps:{latitude,longitude,altitude}? }
//   audio    { type:"audio", duration_ms, bitrate, sample_rate, artist, title, album }
//   document { type:"document", page_count, author, title }
```

### 2.3 Error envelope

```json
{ "error": { "code": "...", "message": "...", "details": null|"…", "requestId": "…" } }
```

Codes the website MUST handle distinctly: `BAD_REQUEST` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `FOLDER_NOT_EMPTY` (409), `INTERNAL_ERROR` (500), `SERVICE_UNAVAILABLE` (503).

### 2.4 Hard rules

1. **Bytes never transit the gateway.** Uploads go straight to the presigned S3 URL; downloads go through signed CloudFront URLs found in response payloads.
2. **No cookie handling.** There is no directory cookie endpoint; a URL from a response is already usable. All v1 cookie/`/storage/access` client logic must be deleted.
3. **`owner_id` is the acting Identity's UUID.** A malformed UUID → `400`; a different Identity → `404` (never `403`).
4. **`cursor`/`next_cursor` are opaque.** Pass them back verbatim; never parse, construct, or reuse one across a different folder.
5. **Reserved path segments** (`media`, `trash`, `uploads`, `folders`, `signed-urls`, `bulk`) are endpoints, never `item_id`s.
6. **Signed URLs are bearer tokens.** Never persist them in HTML, logs, `localStorage`, or a service-worker cache. Re-fetch the listing (or batch-sign) when a URL expires.

### 2.5 Operational facts the website design depends on

- Upload visibility budget: **≤ 5 s p95** (S3 event → SQS → worker indexes the ITEM). Thumbnail-ready: **≤ 30 s p95** for images ≤ 10 MB.
- Owner signed-URL TTL: **6 h**. Presigned upload PUT TTL: **15 min**.
- Upload batch limits (handover §4): **1–50 files per request**; each `size` > 0 and ≤ **5 GB** (single PUT; multipart deferred). `media_metadata` is written at index time (≤ 5 s), so a visible item already has metadata — only `thumbnail_url` is async (≤ 30 s).
- Browse sorts folders-first then files newest-first (server). Name/size/type sort is client-side over the loaded page (bounded).
- `child_count` is the exact direct-child count of the browsed folder.
- Folder hard-delete is **empty-only** (`409 FOLDER_NOT_EMPTY` otherwise). Trash is single-item: trashing a folder does **not** trash its descendants, and its children become unreachable from browse (they are neither trashed nor deleted). Restore returns the folder (and thus re-exposes its children).
- `PATCH` (rename/move) rejects trashed items with `404`. Hard-delete of a trashed item purges it.
- Move targets must be an existing folder `item_id`. The library root (`ROOT#{owner_id}`) is **not** a valid move target — `PATCH`/bulk-move cannot reparent to root (the backend rejects it); items reach root only by being created there.

---

## 3. Locked Decisions (owner Q&A)

| # | Decision | Notes |
|---|----------|-------|
| D1 | **ID-based routes mirror the backend URL scheme** | `/storage/{owner}`, `/storage/{owner}/{item_id}/` (folder), `/storage/{owner}/{item_id}` (detail), `/storage/{owner}/media`, `/storage/{owner}/trash`. File detail is an overlay (no URL change on click); deep-link to the no-slash form is supported. |
| D2 | **File viewer calls the detail endpoint and renders `media_metadata`** | Not the list-level `file_url` only. |
| D3 | **Timeline and trash are dedicated routes** with in-Storage sub-navigation | Flat trash list (no grouping). |
| D4 | **No drag-and-drop** | Move is a "Move to…" folder-picker dialog → `PATCH { parent_id }`. |
| D5 | **Multi-select bulk is in scope** | Bulk delete/move via `POST /storage/bulk` with per-item result rendering. |
| D6 | **Search = client-side filter over the loaded page** | No server endpoint, no debounced network calls. |
| D7 | **Thumbnails on cards, icon fallback when absent** | Videos are assumed to produce thumbnails like images (do not special-case them). |
| D8 | **Optimistic upload tile ≤ 30 s** | Poll the listing every ~3 s; if the item hasn't appeared at 30 s, show a non-error "still processing" state with manual refresh (the PUT already succeeded; only indexing lags). |
| D9 | **No quota messaging** | No server-side quota enforcement exists; do not invent one. Empty-folder/empty-trash states are simple + actionable. |
| D10 | **Full rewrite of `useStorageAPI` / `useStorageController`** | All 13 endpoints; delete every cookie/`/storage/access` trace. |
| D11 | **Error semantics** | `403` → `forbidden` → no-access; `404` → "not found" (never forbidden); `409 FOLDER_NOT_EMPTY` → dedicated dialog; surface `error.code` for other programmatic branches. |
| D12 | **Testing = Cypress with `cy.intercept` stubs + type gates + manual dev verification** | No real-backend E2E; no new test framework/dependency. |

---

## 4. Scope

### 4.1 In scope

1. **Browse** — root and folder, id-based, breadcrumb from the API, thumbnails + icon fallback, `next_cursor` pagination.
2. **File viewer** — detail endpoint, media rendering (image inline; others as download), `media_metadata` info panel, download.
3. **Media timeline** — `/media`, infinite scroll, date-grouped headers from `sort_date`.
4. **Trash** — `/trash`, flat list, restore + permanent delete.
5. **Upload** — intent → direct S3 PUT (XHR progress) → optimistic tile → refresh; multi-file + drag-drop onto the page; per-file progress.
6. **Folders** — create (idempotent), rename, move.
7. **Rename / move** — `PATCH`; "Move to…" dialog; instant (no byte copy).
8. **Delete / trash / restore** — `DELETE` (with confirm + `409` handling), `POST …/trash`, `POST …/restore`.
9. **Multi-select bulk** — checkbox selection; bulk delete/move; per-item result rendering.
10. **Search** — client-side name filter over the loaded page.
11. **Cleanup** — removal of v1 types, cookie logic, and path-based pages; new v2 types and API layer.
12. **Docs** — website `CONTEXT.md`, website `AGENTS.md`, and the cross-domain `CONTEXT.md`/`TODO.md` as needed (see §8.REQ-DOCS).

**Deferred (was §2.1's `signed-urls`):** batch-sign is not built — in-scope pages already receive signed URLs in browse/timeline/detail responses; it is added only when a gallery beyond the loaded page requires it.

### 4.2 Deferred (not this spec)

- Sharing UX / grants / "Shared with me" (backend grant endpoints are a follow-up).
- Video metadata/poster frames (backend follow-up; the website renders videos via signed `file_url` and an icon fallback when `thumbnail_url` is absent).
- Multipart upload (> 5 GB).
- Recursive folder delete (backend rejects non-empty folders; the website guides the Principal to empty/move first).
- Albums, ML features, quotas.

### 4.3 Non-goals

- Making the website a security boundary (services stay authoritative).
- Backend, gateway, or auth/identity service changes.
- New npm dependencies.
- A server-side search implementation.
- **Trash preview:** trashed items are restore + permanent-delete only — not clickable/previewable.
- **Cross-tab logout:** a stale storage tab that 401s after another tab logs out is out of scope (the next navigation re-authenticates via the Route Guard).
- **`POST /storage/signed-urls`:** deferred (see Scope).

---

## 5. Cleanup Requirements (explicit)

These are first-class requirements, not afterthoughts — the v1 client is dead code once v2 lands.

- **REQ-CLEANUP-01:** Delete `useStorageAPI.getStorageAccess`, `useStorageController.getStorageAccess` / `areStorageTokensValid`, the `STORAGE_TOKEN_KEY` constant, and every call to `storage/access`.
- **REQ-CLEANUP-02:** Delete the v1 wire types (`FileMetadata`, `StorageItem` with `resource_id`/`is_folder`, `StorageAccessResponse`) and replace with v2 types (§10).
- **REQ-CLEANUP-03:** Replace the path-based `app/pages/storage/[...path].vue` with nested id-based route files (D1).
- **REQ-CLEANUP-04:** Re-point the `Storage` nav item and any `navigateTo('/storage/...')` calls to the new route scheme (the entitlement-gated nav item itself is unchanged).
- **REQ-CLEANUP-05:** Remove the path-string breadcrumb derivation; breadcrumbs come only from `data.breadcrumb`.

---

## 6. User Stories

### US1 — Browse & navigate (P1)

As a Principal acting as my Identity, I browse my Storage by folder and paginate through it, seeing folders first and thumbnails for media, so I can find my files.

**Independent test:** with the API stubbed, visiting `/storage/{owner}/` renders root items from the stub, clicking a folder navigates to `/storage/{owner}/{folder_id}/` and renders its items + breadcrumb, and "load more" appends the next page.

### US2 — File viewer & metadata (P1)

As a Principal, I click a file and see its rendered media plus its extracted metadata (image dimensions/EXIF/GPS, audio duration/tags, or document page count/author), and can download it.

**Independent test:** clicking a file (or deep-linking `/storage/{owner}/{item_id}`) fires the detail request; the viewer renders `file_url` for an image and the correct `media_metadata` fields in the info panel; the download button uses `file_url`.

### US3 — Media timeline (P1)

As a Principal, I see a flat chronological timeline of my images and videos, grouped by capture date and paginated by infinite scroll.

**Independent test:** `/storage/{owner}/media` renders date-grouped items from the stub, and scrolling past the bottom fetches the `next_cursor` page and appends it under the right date group.

### US4 — Upload (P1)

As a Principal, I upload one or many files into the current folder, see per-file progress, and see them appear in the listing once indexed.

**Independent test:** the upload flow fires `POST /storage/uploads`, PUTs each file to its `upload_url` with the matching `Content-Type`, shows progress, then shows an optimistic tile and refreshes the listing until the item appears.

### US5 — Folder create (P1)

As a Principal, I create a folder in the current location.

**Independent test:** "New folder" fires `POST /storage/folders` with the current `parent_id` (or none at root), then the listing refreshes with the new folder.

### US6 — Rename / move (P1)

As a Principal, I rename an item and move it to another folder without waiting on byte copies.

**Independent test:** rename fires `PATCH { name }`; move opens a folder-picker and fires `PATCH { parent_id }`; both refresh the listing. Moving a folder into itself/descendant surfaces the `400` message.

### US7 — Delete, trash & restore (P1)

As a Principal, I hard-delete files/empty folders (with confirmation), trash items, and restore them from the trash page.

**Independent test:** delete fires `DELETE` (and shows the "folder isn't empty" dialog on `409`); trash fires `POST …/trash` and the item leaves the listing; the trash page lists it and restore fires `POST …/restore`.

### US8 — Multi-select bulk (P1)

As a Principal, I select multiple items and delete or move them in one action, seeing per-item outcomes.

**Independent test:** checkboxes select items; a bulk bar offers delete/move; `POST /storage/bulk` fires; per-item `ok`/`failed` results render (e.g. a non-empty folder shows "failed").

### US9 — Search/filter (P2)

As a Principal, I filter the currently loaded folder/page by name.

**Independent test:** typing in the filter input narrows the rendered items to name-substring matches without any network request.

### US10 — No-access & error semantics (P1, invariant)

As a Principal, incorrect access or a backend error is reported correctly and safely: 403 → the no-access state; 404 → "not found"; 409 → a specific dialog; other errors → a generic message.

**Independent test:** each stub response drives the correct UI state with no string-matching on the body.

---

## 7. Acceptance Criteria

### Browse (US1)

- **AC-01:** `/storage/{owner}/` calls `GET /storage/{owner}` (or `/storage/{owner}/`) exactly once on mount and renders the items grid (folders first as returned).
- **AC-02:** Folder navigation is by `item_id`: clicking a folder navigates to `/storage/{owner}/{folder_id}/` and calls `GET /storage/{owner}/{folder_id}/`.
- **AC-03:** Breadcrumbs render from `data.breadcrumb` (`item_id`+`name`), with a client-side "My Storage" root link to `/storage/{owner}/`; no breadcrumb name is derived from the URL.
- **AC-04:** `next_cursor` is passed back verbatim for the next page; navigating to a different folder resets pagination and never reuses a prior cursor.
- **AC-05:** Cards render `thumbnail_url` when present (image/video) and fall back to the folder/file icon otherwise; folders always render the folder icon.
- **AC-06:** `child_count` (when rendered) reflects the API value; no client-side derivation.

### File viewer (US2)

- **AC-07:** Opening a file calls `GET /storage/{owner}/{item_id}` (detail), not the list-level URL.
- **AC-08:** An image renders inline via `file_url`; non-image media renders a download card.
- **AC-09:** The info panel shows `name`, `size_bytes`, `media_type`/`content_type`, `created_date`, and the `media_metadata` fields for its `type` (image dimensions/EXIF/GPS; audio duration/bitrate/sample_rate/artist/title/album; document page_count/author/title).
- **AC-10:** Download opens `file_url` (a signed bearer URL) without persisting it.
- **AC-11:** Deep-link `/storage/{owner}/{item_id}` (no trailing slash) opens the viewer; if the detail returns `kind: "FOLDER"`, redirect to `/storage/{owner}/{item_id}/`.

### Timeline (US3)

- **AC-12:** `/storage/{owner}/media` calls `GET /storage/{owner}/media` and renders a flat, newest-first list of images/videos.
- **AC-13:** Items are grouped into date headers by `sort_date` (capture date fallback upload date); the grouping key is derived client-side from `sort_date`, not `created_date`.
- **AC-14:** Infinite scroll appends `next_cursor` pages and keeps date grouping correct across page boundaries.

### Upload (US4)

- **AC-15:** The upload flow calls `POST /storage/uploads` with `{ files: [{ parent_id?, name, content_type, size }] }`; `parent_id` is the current folder's `item_id` (omitted at root).
- **AC-16:** Each `upload_url` is PUT directly with the exact `content_type` from the intent (never through the API gateway); bytes are sent via XHR so per-file progress is observable.
- **AC-17:** On PUT success an optimistic tile appears immediately; the listing then polls (≈3 s) for the indexed item and refreshes when it appears.
- **AC-18:** If the item has not appeared after 30 s, the tile transitions to a non-error "still processing" state with a manual refresh action (not a red failure — the PUT succeeded).
- **AC-19:** Client-side validation matches the contract: `size > 0` and `≤ 5 GB`; `name` is a single segment (no `/`, `\`, leading `.`, `..`, leading/trailing whitespace) and `≤ 255` chars; batch ≤ 50 files. Invalid files are rejected before any request.
- **AC-20:** No upload bytes transit the API gateway (verified: the PUT targets the presigned S3 URL).

### Folders (US5)

- **AC-21:** "New folder" calls `POST /storage/folders` with `{ parent_id?, name }` and refreshes the listing; a `400`/duplicate-name outcome surfaces the API message.

### Rename / move (US6)

- **AC-22:** Rename calls `PATCH /storage/{owner}/{item_id}` with `{ name }` and refreshes.
- **AC-23:** Move opens a folder-picker (no drag-and-drop) and calls `PATCH` with `{ parent_id }`, where `parent_id` is always an existing folder `item_id` (moving to the library root is **not** offered — `ROOT#{owner_id}` is not a valid target); a `400` (e.g. move into self/descendant) surfaces the API message.

### Delete / trash / restore (US7)

- **AC-24:** Delete shows a confirmation dialog (the website owns confirmation) and calls `DELETE`; `204` removes the item from the listing.
- **AC-25:** `409 FOLDER_NOT_EMPTY` renders a "this folder isn't empty" dialog (not a generic error); the item is retained.
- **AC-26:** Trash calls `POST …/trash` and the item leaves the listing immediately.
- **AC-27:** The trash page calls `GET /storage/{owner}/trash`, lists items flat, and each item offers restore (`POST …/restore`) and permanent delete (`DELETE`).
- **AC-28:** Trashing a folder from **browse** with `child_count > 0` (from `BrowseData.child_count`) shows a confirmation that its children will be hidden (not trashed) until the folder is restored.

### Bulk (US8)

- **AC-29:** Multi-select toggles items into a selection; the bulk bar enables delete/move when ≥ 1 item is selected.
- **AC-30:** Bulk delete calls `POST /storage/bulk` with `{ action: "delete", items }`; bulk move calls `{ action: "move", parent_id, items }` (≤ 25 items per call).
- **AC-31:** Per-item `results` render individually; `failed` items show their `error` (e.g. non-empty folder), and the listing refreshes for the `ok` items.

### Search (US9)

- **AC-32:** The filter input narrows rendered items to case-insensitive name substring matches over the **loaded** page only, with zero network requests.

### No-access & errors (US10)

- **AC-33:** The entitlement gate is unchanged: `canUseStorage()` is the single source of truth; the no-access state renders with zero `/storage/*` requests; the Route Guard stays authentication-only.
- **AC-34:** A `403 FORBIDDEN` response yields the `forbidden` result and the no-access state (not the generic error box).
- **AC-35:** A `404 NOT_FOUND` response renders a "not found" message — never the no-access/forbidden state, never a 403 interpretation.
- **AC-36:** A `409 FOLDER_NOT_EMPTY` is distinguished by `error.code` and drives the dedicated dialog.
- **AC-37:** Other `4xx`/`5xx` responses render the API `error.message` (fallback to a generic message) with no raw token or signed URL ever logged.
- **AC-38:** Given a list-level `file_url`/`thumbnail_url` that fails to load (image `onerror`), the viewer re-fetches the item detail **once**; if the refreshed URL also fails, it shows "This link has expired — refresh the page." (signed-URL expiry recovery).
- **AC-39:** Given `route.params.owner` ≠ the acting Identity UUID, when the page mounts, `navigateTo('/storage/{actingId}/', { replace: true })` fires **before any storage API call**.
- **AC-40:** When a timeline page is appended, `item_id`s are de-duplicated (a re-indexed item renders once) and the list is re-grouped/re-sorted so an item with a newer `sort_date` lands at the top and its date header renders correctly.
- **AC-41:** A PUT failure (network, or S3 `403` from an expired presigned URL) renders a retriable error tile; an optimistic tile is removed once its `item_id` appears in the listing (no double render).
- **AC-42:** If both `file.type` and the inferred content type are empty, the upload is rejected client-side with "Cannot determine file type" (no request).
- **AC-43:** An action-time `403` (mid-session entitlement loss) surfaces the no-access state; per-item bulk `failed` results are for item-level outcomes (e.g. non-empty folder), never entitlement.

---

## 8. Functional Requirements

### Types & API layer (D10, D11)

- **REQ-01:** Rewrite `app/types/storage.ts` with v2 types (§10) using strict TypeScript; `kind` is `'FILE' | 'FOLDER'`; `media_metadata` is a discriminated union on `type`.
- **REQ-02:** Extend the failure variant of `Result<T>` in `app/types/common.ts` with an optional `code?: string` (backward-compatible), so `useStorageAPI` can surface the backend `error.code` for programmatic branching (403 stays on the existing `forbidden?: boolean`).
- **REQ-03:** Rewrite `useStorageAPI` with one method per **in-scope** endpoint (12 of §2.1; `POST /storage/signed-urls` is deferred — not built until a gallery feature needs it), all sharing a `fetchAPI` helper that (a) attaches `Authorization: Bearer <id_token>`, (b) maps `403` → `{ success:false, forbidden:true, error: STORAGE_NO_ACCESS_MESSAGE }`, (c) maps non-2xx to `{ success:false, error: message, code }` from the envelope, and (d) handles `204` (DELETE) as success without a body.
- **REQ-04:** Remove `useStorageController` (its cookie state is deleted and its only remaining role was passthrough); `useStorageAPI` becomes the single fetch layer. Add two stateless composables — `useStorageBrowse` (shared browse page state machine: items/breadcrumb/cursor/selection/actions/search) and `useStorageUpload` (intent → per-file PUT with progress) — with pages holding their own reactive state via these composables (no module-global storage state).

### Routing & navigation (D1)

- **REQ-05:** Replace `app/pages/storage/[...path].vue` with nested routes: `[owner]/index.vue` (root browse), `[owner]/media.vue` (timeline), `[owner]/trash.vue` (trash), `[owner]/[item].vue` (folder browse on trailing slash, detail otherwise). Keep `app/pages/storage/index.vue` as the entitlement-gated redirect to `/storage/{owner}/`.
- **REQ-06:** `[owner]/[item].vue` branches on `route.path.endsWith('/')`: trailing slash → folder browse (`GET …/{item_id}/`); no slash → detail (`GET …/{item_id}`), redirecting a returned `FOLDER` to the slash form.
- **REQ-07:** Reserved segments `media`/`trash` must never be treated as `item_id`s (they are static routes); a `400` from browsing a file-with-trailing-slash is surfaced as a friendly message.
- **REQ-08:** The in-Storage sub-navigation (Browse / Timeline / Trash) is available from the Storage pages; the global nav's single "Storage" item is unchanged.

### Browse (US1)

- **REQ-09:** Root and folder browse render a grid of `StorageItemSummary`s, folders first (as returned), each card linking/clicking per D1/D2, with `thumbnail_url` image + icon fallback.
- **REQ-10:** Pagination uses `next_cursor` verbatim; folder/route changes reset the cursor and clear stale items.

### Viewer (US2)

- **REQ-11:** The file viewer is an overlay that fetches detail on open, renders image inline (else a download card), shows the `media_metadata` info panel, and downloads via `file_url`.

### Timeline (US3)

- **REQ-12:** The timeline page fetches `GET …/media`, groups by `sort_date`-derived date headers, and infinite-scrolls on `next_cursor`.

### Upload (US4)

- **REQ-13:** Upload UI supports a button + multi-file picker + drag-drop onto the page; per-file progress is shown via XHR `upload.onprogress`.
- **REQ-14:** The flow is: validate → `POST /storage/uploads` → for each `upload_url`, `PUT` bytes with the matching `Content-Type` → optimistic tile → poll (≈3 s) → refresh; 30 s cap with a non-error "still processing" state (D8).
- **REQ-15:** No upload bytes transit the gateway (hard rule 1).

### Folders / rename / move (US5, US6)

- **REQ-16:** "New folder" → `POST /storage/folders`; rename → `PATCH { name }`; move → folder-picker → `PATCH { parent_id }` where `parent_id` is an existing folder `item_id` (never root). All refresh the affected listing.

### Delete / trash / restore (US7)

- **REQ-17:** Delete → confirm → `DELETE`; `409` → dedicated "folder isn't empty" dialog. Trash → `POST …/trash`. Trash page → `GET …/trash` with restore and permanent-delete actions. Folder trash with `child_count > 0` → confirmation (children hidden until restore).

### Bulk (US8)

- **REQ-18:** Multi-select checkboxes + a bulk action bar; bulk delete/move via `POST /storage/bulk` (≤ 25 items); per-item results render with the failed item's `error`.

### Search (US9)

- **REQ-19:** Client-side name filter over loaded items; no network call.

### No-access & errors (US10)

- **REQ-20:** Preserve the existing entitlement/no-access behavior unchanged (REQ-CLEANUP does not touch `canUseStorage()`, `NoAccess.vue`, or `auth.global.ts`).
- **REQ-21:** Map errors per D11/§2.3; never log tokens or signed URLs.
- **REQ-22:** On a failed image/thumbnail load, re-fetch the item detail once and surface an "expired — refresh" fallback (AC-38); do not persist signed URLs across unmount (NFR-05).

### Docs (D12-adjacent)

- **REQ-DOCS-01:** Update website `CONTEXT.md` Storage section to the v2 model (id-based URLs, `item_id`/`kind`, timeline, trash, upload, no-access term retained).
- **REQ-DOCS-02:** Update website `AGENTS.md` where routing/pages/Known Debt changed (new route files, testing approach, any new debt).
- **REQ-DOCS-03:** Update the cross-domain `CONTEXT.md` and `TODO.md` only if a term or open item shifts (the Storage Service description is already v2-correct); otherwise leave them untouched.

---

## 9. Non-Functional Requirements

- **NFR-01:** No new npm dependencies. Upload progress uses XHR/`fetch`; drag-drop uses native events; no drag-and-drop library; no search library; no test framework (Cypress already exists).
- **NFR-02:** `npm run generate` (the production artifact) must pass and remain the deploy target; `npm run build` and `npx vue-tsc --noEmit` must pass; `npx tsc --noEmit -p cypress/tsconfig.json` must pass for any Cypress changes.
- **NFR-03:** Storage routes remain `prerender: false` + `robots: false`; no entitlement/token evaluation happens at prerender/SSR time (client-only, `isClientReady` gating where nav/state is client-derived).
- **NFR-04:** No hydration-mismatch warnings on the prerendered routes (nav gating stays behind the existing `isClientReady` flag).
- **NFR-05:** Signed URLs are bearer tokens: never rendered into prerendered HTML, never written to `localStorage`, never logged, never service-worker cached. Re-fetch (or batch-sign) on expiry.
- **NFR-06:** `~/app/...` imports are type-only; value imports use relative paths or Nuxt auto-imports (per website AGENTS.md).
- **NFR-07:** Type discipline is strict; the `Result<T>` and type changes are backward compatible for unaffected callers.
- **NFR-08:** Accessibility: interactive items are keyboard-operable (buttons/links, not div-only click handlers where a `<button>`/`<a>` suffices); icons decorative (`aria-hidden`); dialogs have accessible labels.
- **NFR-09:** Bundle discipline: list pages render without follow-up detail calls (list payloads already carry `file_url`/`thumbnail_url`); the detail call happens only on file-open.
- **NFR-10:** Comments explain why, never what; ≤ 2 lines; no narration (master AGENTS).

---

## 10. Key Entities

| Entity | Definition | Relevance |
|--------|-----------|-----------|
| **Principal** | The authenticated cryptographic entity (who you are after login). | Holds the ID token; `canUseStorage()` gates the Storage UI. |
| **Identity / Acting Identity** | The persona a Principal acts as; `owner_id` in storage URLs is the acting Identity UUID. | The single `owner_id` the website reads via `getActingIdentity()`. |
| **Entitlement** | Principal-level `"storage"` capability claim. | UX gate only; the service's 403 remains authoritative. |
| **ITEM** | The storage domain's canonical file-or-folder record, discriminated by `kind`. | The website's "Storage Item" (file or folder). |
| **item_id** | Stable UUIDv4 identifying an ITEM; never changes on rename/move. | The id in website routes and every item-addressing call. |
| **parent_id** | Adjacency-list pointer to the containing folder (or `ROOT#{owner_id}`). | Upload target and move destination. |
| **kind** | `FILE` \| `FOLDER`. | Drives icon, navigation, and which endpoints apply. |
| **Signed URL** | A CloudFront URL (Policy/Signature/Key-Pair-Id) scoped to one object. | The only way to read bytes; a bearer token (NFR-05). |
| **Cursor** | Opaque pagination token. | Passed verbatim; never reused across folders. |
| **Breadcrumb** | Ancestor chain (`item_id`+`name`) from the browse response. | Replaces path-string breadcrumbs. |
| **sort_date** | Timeline order (EXIF capture date, else upload date). | Timeline grouping key. |
| **MediaMetadata** | Content-derived metadata (image/audio/document). | Rendered only in the viewer info panel. |
| **Upload Intent** | API-validated upload record → presigned PUT URL. | Step one of the two-step upload. |
| **No-access state** | The "You don't have access to storage" UI. | Rendered on missing entitlement or a storage 403. |

---

## 11. Assumptions

- The dev gateway (`dev-api.fromthehart.tech`) and dev Storage Lambda already serve the v2 contract (the handover states storage-v2 is deployed); manual verification targets dev.
- `route.path` preserves the trailing slash in Nuxt/vue-router (verified against installed `vue-router@5.6.1`: matching is `strict: false` but `route.path` carries the raw path), so D1's trailing-slash branch is reliable.
- A Principal with a token lacking `"storage"` (or no token) sees no Storage nav item and the no-access state on direct navigation (existing behavior, unchanged).
- `child_count` reflects the browsed folder's exact direct-child count for single-user browsing (the backend filters `items` to the owner but counts all rows — for the single owner these agree; the website uses the API value verbatim).
- Video items may or may not have `thumbnail_url` (thumbnail generation is backend-determined); the website always renders icon fallback when absent and never assumes video-specific behavior (D7).
- Signed URLs returned by browse/timeline/detail are already valid; the website does not sign anything itself and uses `POST /storage/signed-urls` only if a future need (e.g. a gallery beyond the loaded page) arises — not required for the in-scope pages.
- The Route Guard continues to handle `401` (expired/invalid token) via redirect on **navigation**; an in-flight storage `401` surfaces an error and the next navigation triggers the Route Guard re-auth.
- `jwt-decode` is already a dependency (used by `useAuthController`); the Cypress fake-token technique relies on it decoding without verifying, and on the verified claim names `exp`/`email_verified`/`acting_identity`/`entitlements`.
- `@nuxt/image`'s `NuxtImg` must **not** be used for signed CloudFront URLs (it may rewrite query params); signed thumbnails use a plain `<img>` (design §7.2).
- Trailing-slash routing depends on `vue-router`'s `route.path` preservation (verified against the installed version); a Nuxt/vue-router major upgrade is a re-verify trigger for §5.

---

## 12. Constraints

- **Stack:** Nuxt 3 + Vue 3 `<script setup lang="ts">`, Tailwind, Nuxt UI v4, `@nuxt/image`. No new deps (NFR-01).
- **Deployment model:** hybrid SSG/SPA — `/storage/**` is client-rendered via the SPA fallback; `.output/public` from `npm run generate` is the only production artifact.
- **Client-only auth state:** ID token in `localStorage` + the reactive `useAuthController` singleton; no SSR token/evaluation.
- **No backend/gateway/auth/identity changes:** this spec is website-only.
- **No root ADR files:** no architecture-significant decision rises to the storage repo's `docs/adr/` level; decisions live in this spec's design.md.
- **Rollback:** per-file revert; each story independently revertible at the file level.

---

## 13. Edge Cases

- **EC-01:** `entitlements` claim absent/non-array → `getEntitlements()` returns `[]` → Storage hidden (existing, fail-closed).
- **EC-02:** `owner_id` mismatch → backend `404`; the website renders "not found", never "forbidden".
- **EC-03:** Deep-link to a **folder** without trailing slash → detail returns `kind: "FOLDER"` → redirect to slash form.
- **EC-04:** Deep-link to a **file** with trailing slash → backend `400` ("cannot browse a file") → friendly message (and optionally redirect to the no-slash form).
- **EC-05:** Reserved segment `media`/`trash` in the item position → static route wins, never treated as `item_id`.
- **EC-06:** `next_cursor` reused across folders → forbidden by design; the website resets pagination on folder/route change.
- **EC-07:** File with no `thumbnail_url` → icon fallback (thumbnails are async; ≤ 30 s p95).
- **EC-08:** Upload PUT succeeds but the item hasn't indexed within 30 s → non-error "still processing" tile + manual refresh (PUT already succeeded).
- **EC-09:** Upload validation failures (bad name, size > 5 GB, > 50 files) → rejected client-side before any request.
- **EC-10:** Folder delete with children → `409 FOLDER_NOT_EMPTY` → dedicated dialog; item retained.
- **EC-11:** Folder trash with children → confirmation that children are hidden until restore (backend trashes only the folder).
- **EC-12:** `PATCH` on a trashed item → `404` (the trash page offers restore/delete only, no rename/move).
- **EC-13:** Bulk partial failure (e.g. non-empty folder) → per-item `failed` + error, others succeed.
- **EC-14:** Signed URL expiry (6 h) → re-fetch the listing/detail; never cache or reconstruct the URL.
- **EC-15:** In-flight storage call returns 403 after entitlement loss → no-access state (existing `forbidden` path).
- **EC-16:** Empty folder / empty trash / empty timeline → simple, actionable empty states (D9); no quota messaging.
- **EC-17:** Both `file.type` and inferred content type empty → reject client-side "Cannot determine file type" (AC-42).
- **EC-18:** Presigned PUT URL expires (15 min) or a PUT fails → retriable error tile; the already-created intent is inert (24 h TTL) and can be ignored.
- **EC-19:** A folder/file **named** `media`/`trash` is fine — reserved segments apply only to the URL's `item_id` position; navigation uses `item_id`, never the name.
- **EC-20:** A mid-session action returns `403` → no-access state (entitlement loss), not a generic error (AC-43).

---

## 14. Success Criteria

- **SC-01:** Against the dev backend, a storage-entitled Principal can browse root/folders, open a file with metadata, view the timeline, upload (with progress + optimistic tile), create folders, rename/move, delete, trash/restore, and bulk delete/move — all matching the v2 contract.
- **SC-02:** A non-entitled Principal (or Anonymous) sees no Storage nav item and the no-access state on direct navigation with zero storage API calls (regression-free).
- **SC-03:** `403` → no-access; `404` → "not found"; `409 FOLDER_NOT_EMPTY` → dedicated dialog; all without string-matching bodies.
- **SC-04:** No v1 cookie/`/storage/access` code or v1 wire types remain (`grep` for `storage/access`, `getStorageAccess`, `areStorageTokensValid`, `resource_id`, `is_folder`, `file_name` returns nothing in the storage app code).
- **SC-05:** `npm run generate`, `npm run build`, `npx vue-tsc --noEmit`, and (for Cypress changes) `npx tsc --noEmit -p cypress/tsconfig.json` all pass; Cypress specs pass against stubs.
- **SC-06:** No new npm dependencies; `auth.global.ts` diff is empty; signed URLs are never persisted/logged.
- **SC-07:** Website `CONTEXT.md`, `AGENTS.md`, and cross-domain `CONTEXT.md`/`TODO.md` are updated per REQ-DOCS.

---

## 15. Glossary

| Term | Definition |
|------|-----------|
| **Principal** | The authenticated entity holding the ID token. Avoid "user". |
| **Acting Identity** | The Identity the Principal is operating as; its UUID is the storage `owner_id`. |
| **Entitlement** | Principal-level `"storage"` claim; absent == empty. |
| **ID Token** | OIDC JWT in `localStorage['id_token']` + the reactive controller ref. |
| **Route Guard** | `app/middleware/auth.global.ts` — authentication-only (unchanged). |
| **Storage Item** | A file or folder in the browser (the website's term for an ITEM). |
| **item_id** | Stable UUIDv4; the id in routes and item-addressing calls. |
| **kind** | `FILE` \| `FOLDER`. |
| **Signed URL** | Per-file CloudFront URL; a bearer token. |
| **Cursor** | Opaque pagination token. |
| **Breadcrumb** | Ancestor chain from the browse response. |
| **sort_date** | Timeline order (capture date fallback upload date). |
| **MediaMetadata** | Content-derived metadata (image/audio/document). |
| **Upload Intent** | API-validated upload record returning a presigned PUT URL. |
| **No-access state** | "You don't have access to storage" UI (existing, retained). |
| **Client-ready flag** | `onMounted`-flipped ref gating client-only nav decisions (existing pattern). |

---

## 16. Open Questions

No blocking ambiguities remain. Two supporting sub-decisions are resolved here and materialised in design.md:

- **OQ-01 — Where upload orchestration lives (RESOLVED):** a dedicated storage composable (e.g. `useStorageUpload`) owning intent→PUT-progress→poll, rather than inline in a page, because the same flow is reachable from root browse, folder browse, and (potentially) timeline. `useStorageController` remains the thin stateless facade.
- **OQ-02 — Timeline/trash entry point (RESOLVED):** an in-Storage sub-navigation (Browse / Timeline / Trash) rendered by the Storage pages, not new global nav items (keeps the global nav unchanged and scopes storage chrome to storage routes).

---

## 17. Traceability

| AC | REQ | Story |
|----|-----|-------|
| AC-01…AC-06 | REQ-05…REQ-10 | US1 |
| AC-07…AC-11 | REQ-11 | US2 |
| AC-12…AC-14 | REQ-12 | US3 |
| AC-15…AC-20 | REQ-13…REQ-15 | US4 |
| AC-21 | REQ-16 | US5 |
| AC-22…AC-23 | REQ-16 | US6 |
| AC-24…AC-28 | REQ-17 | US7 |
| AC-29…AC-31 | REQ-18 | US8 |
| AC-32 | REQ-19 | US9 |
| AC-33…AC-37 | REQ-20…REQ-21 | US10 |
| AC-38 | REQ-22 | US2 |
| AC-39 | REQ-05 | US1 (routing) |
| AC-40 | REQ-12 | US3 |
| AC-41 | REQ-14 | US4 |
| AC-42 | REQ-13 | US4 |
| AC-43 | REQ-21 | US10 |
| — | REQ-01…REQ-04, REQ-CLEANUP-01…05 | Types/API/cleanup |
| — | REQ-DOCS-01…03 | Docs |
