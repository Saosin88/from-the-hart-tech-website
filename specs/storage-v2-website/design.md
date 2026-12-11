# Storage v2 — Website Integration: Design

> **Status:** Draft — design phase.
> **Traceability:** every decision references `REQ-*`, `AC-*`, `D#` (locked in requirements §3), and `US#` from `requirements.md`. The frozen backend contract is `requirements.md` §2.

---

## 1. Architecture Overview

```
  Browser (Nuxt SPA, client-only /storage/**)
  ─────────────────────────────────────────────

  StoragePage (index / [owner]/{index,media,trash,[item]})
        │  useStorageGuard (entitlement + acting Identity)
        ▼
  StorageBrowser ──── useStorageBrowse ────┐
        │              useStorageUpload ───┼──▶ useStorageAPI ──▶ fetch ──▶ API Gateway ──▶ Storage HTTP Worker
        │                                  │
        ▼                                  │
  FileViewer (detail) ─────────────────────┘
        │
        └──▶ <img src="{file_url}">  (CloudFront signed URL, direct)
```

Two planes, matching the backend:

- **Control plane** (small JSON) — every list/detail/mutation goes through `useStorageAPI` → the API Gateway. No file bytes here.
- **Data plane** (file bytes) — `file_url`/`thumbnail_url` are rendered directly as `img`/download targets (CloudFront signed URLs); uploads PUT directly to the presigned S3 URL via XHR.

**Key invariant (hard rule 1/2):** `useStorageAPI` never proxies bytes; there is no cookie logic anywhere.

---

## 2. File Structure (changes)

```
app/
├── composables/
│   ├── useStorageAPI.ts          # REWRITE — 13 fetch verbs + shared fetchAPI
│   ├── useStorageBrowse.ts       # NEW — shared browse page state machine
│   ├── useStorageUpload.ts       # NEW — intent → direct S3 PUT (progress) flow
│   ├── useStorageGuard.ts        # NEW — entitlement gate + acting Identity
│   └── useStorageController.ts   # DELETE (cookie state gone; only passthrough remained)
├── types/
│   ├── common.ts                 # EDIT — Result<T> failure gains `code?: string`
│   └── storage.ts                # REWRITE — v2 wire types
├── utils/
│   └── storage.ts                # EDIT — keep STORAGE_NO_ACCESS_MESSAGE; add pure helpers
├── components/storage/
│   ├── Breadcrumbs.vue           # REWRITE — API-driven breadcrumb
│   ├── ItemCard.vue              # REWRITE — thumbnail + icon fallback + selection + optimistic tile
│   ├── FileViewer.vue            # REWRITE — detail + media_metadata overlay
│   ├── NoAccess.vue              # UNCHANGED
│   ├── StorageBrowser.vue        # NEW — shared browse body (toolbar/grid/dialogs/bulk/viewer)
│   ├── StorageSubnav.vue         # NEW — Browse / Timeline / Trash
│   ├── MoveDialog.vue            # NEW — folder picker (move destination)
│   ├── RenameDialog.vue          # NEW — single-input rename
│   ├── ConfirmDialog.vue         # NEW — generic confirm (delete/trash)
│   ├── BulkActionBar.vue         # NEW — multi-select actions
│   └── EmptyState.vue            # NEW — empty folder/trash/timeline state
└── pages/storage/
    ├── index.vue                 # REWRITE — redirect → /storage/{owner}/
    ├── [owner]/
    │   ├── index.vue             # NEW — root browse (StorageBrowser, folderId undefined)
    │   ├── media.vue             # NEW — timeline (date-grouped infinite scroll)
    │   ├── trash.vue             # NEW — trash list + restore/permanent-delete
    │   └── [item].vue            # NEW — folder browse (trailing slash) / detail overlay (no slash)
```

`[...path].vue` is **deleted**. `NoAccess.vue`, `STORAGE_NO_ACCESS_MESSAGE`, `canUseStorage()`, and `auth.global.ts` are **untouched** (REQ-20).

---

## 3. Type Design (`app/types/storage.ts`, REQ-01)

Strict TypeScript, discriminated unions where the contract varies.

```typescript
export type ItemKind = 'FILE' | 'FOLDER'
export type MediaType = 'Image' | 'Video' | 'Audio' | 'Document' | 'Unknown' | 'Folder'

export interface BreadcrumbEntry {
  item_id: string
  name: string
}

export interface StorageItemSummary {
  item_id: string
  kind: ItemKind
  name: string
  size_bytes: number
  media_type: MediaType
  content_type: string
  created_date: number   // ms
  sort_date: number      // ms
  thumbnail_url?: string // files only; present iff thumbnail_ready
  file_url?: string      // files only
}

export interface BrowseData {
  breadcrumb: BreadcrumbEntry[]
  items: StorageItemSummary[]
  next_cursor: string | null
  child_count: number
}

export interface TimelineData {
  items: StorageItemSummary[]
  next_cursor: string | null
}

export interface ImageMediaMetadata {
  type: 'image'
  width: number
  height: number
  exif?: Record<string, unknown>
  gps?: { latitude: number; longitude: number; altitude: number }
}
export interface AudioMediaMetadata {
  type: 'audio'
  duration_ms: number
  bitrate: number
  sample_rate: number
  artist?: string | null
  title?: string | null
  album?: string | null
}
export interface DocumentMediaMetadata {
  type: 'document'
  page_count: number
  author?: string | null
  title?: string | null
}
export type MediaMetadata = ImageMediaMetadata | AudioMediaMetadata | DocumentMediaMetadata

export interface StorageItemDetail {
  item_id: string
  owner_id: string
  parent_id: string        // may be "ROOT#{owner_id}"
  kind: ItemKind
  name: string
  size_bytes: number
  media_type: MediaType
  content_type: string
  created_date: number
  sort_date: number
  trash: boolean
  thumbnail_ready: boolean
  media_metadata?: MediaMetadata
  thumbnail_url?: string
  file_url?: string
}

export interface PageParams { limit?: number; cursor?: string }

export interface UploadFileRequest { parent_id?: string; name: string; content_type: string; size: number }
export interface UploadIntent { item_id: string; upload_url: string; expires_at: number }
export interface UploadsData { uploads: UploadIntent[] }

export interface CreateFolderRequest { parent_id?: string; name: string }
export interface RenameRequest { name?: string; parent_id?: string }

export interface BulkRequest { action: 'delete' | 'move'; items: string[]; parent_id?: string }
export interface BulkItemResult { item_id: string; status: 'ok' | 'failed'; error?: string }
export interface BulkData { results: BulkItemResult[] }

// Signed-URL request/response types are deferred — `POST /storage/signed-urls` is out of scope.
```

**`Result<T>` (REQ-02)** in `app/types/common.ts`:

```typescript
export type Result<T> =
  | { success: true; data: T }
  | { success: false; error: string; forbidden?: boolean; code?: string }
```

---

## 4. API Layer (`useStorageAPI`, REQ-03)

### 4.1 Shared `fetchAPI`

```typescript
async function fetchAPI<T>(path: string, options: RequestInit = {}): Promise<Result<T>> {
  try {
    const idToken = authController.getIdToken()
    const response = await fetch(`${baseUrl}/${path}`, {
      ...options,
      method: options.method ?? 'GET',
      headers: {
        ...(idToken && { Authorization: `Bearer ${idToken}` }),
        ...(options.headers ?? {}),
      },
    })

    if (response.status === 403) {
      // 403 = authoritative FORBIDDEN → no-access (status-based, never body-parsed).
      return { success: false, error: STORAGE_NO_ACCESS_MESSAGE, forbidden: true, code: 'FORBIDDEN' }
    }

    if (response.status === 204) {
      return { success: true, data: undefined as T }   // DELETE
    }

    if (!response.ok) {
      let message = 'Request failed. Please try again.'
      let code: string | undefined
      try {
        const body = await response.json()
        code = body.error?.code
        message = body.error?.message || message
      } catch { message = `Request failed with status ${response.status}` }
      return { success: false, error: message, code }
    }

    const data = await response.json()
    return { success: true, data: data.data }
  } catch (error) {
    // Existing network-error shape (TypeError on fetch), no token/log noise.
    ...
  }
}
```

### 4.2 Methods (12)

| Method | HTTP | Path |
|---|---|---|
| `browseRoot(ownerId, params?)` | GET | `storage/{ownerId}` |
| `browseFolder(ownerId, folderId, params?)` | GET | `storage/{ownerId}/{folderId}/` |
| `getItem(ownerId, itemId)` | GET | `storage/{ownerId}/{itemId}` |
| `getTimeline(ownerId, params?)` | GET | `storage/{ownerId}/media` |
| `getTrash(ownerId, params?)` | GET | `storage/{ownerId}/trash` |
| `createUploads(files)` | POST | `storage/uploads` |
| `createFolder(request)` | POST | `storage/folders` |
| `updateItem(ownerId, itemId, request)` | PATCH | `storage/{ownerId}/{itemId}` |
| `deleteItem(ownerId, itemId)` | DELETE | `storage/{ownerId}/{itemId}` (→ `Result<void>`) |
| `trashItem(ownerId, itemId)` | POST | `storage/{ownerId}/{itemId}/trash` |
| `restoreItem(ownerId, itemId)` | POST | `storage/{ownerId}/{itemId}/restore` |
| `bulk(request)` | POST | `storage/bulk` |

Query strings (`limit`, `cursor`) are built with `URLSearchParams`; `cursor` is passed verbatim (never parsed).

`createUploads`, `createFolder`, `updateItem`, and `bulk` set `Content-Type: application/json` and `JSON.stringify` their bodies.

---

## 5. Routing (REQ-05..REQ-08)

| File | URL | Behaviour |
|---|---|---|
| `index.vue` | `/storage` | entitlement gate → `navigateTo('/storage/{owner}/', { replace: true })` |
| `[owner]/index.vue` | `/storage/{owner}` (or `/`) | root browse |
| `[owner]/media.vue` | `/storage/{owner}/media` | timeline |
| `[owner]/trash.vue` | `/storage/{owner}/trash` | trash |
| `[owner]/[item].vue` | `/storage/{owner}/{item_id}` | detail overlay (no trailing slash) |
| `[owner]/[item].vue` | `/storage/{owner}/{item_id}/` | folder browse (trailing slash) |

**Trailing-slash branch (D1, verified):** vue-router matches both forms to `[item].vue` (`strict: false`), but `route.path` preserves the raw trailing slash (checked against installed `vue-router@5.6.1` `parseURL`/`resolve`). The page branches on `route.path.endsWith('/')`:

- trailing slash → render `StorageBrowser` with `folderId = route.params.item` (folder browse `GET …/{item_id}/`).
- no slash → render `FileViewer` with `itemId = route.params.item` (detail `GET …/{item_id}`); `FileViewer` emits `folderDetected` if the detail is a `FOLDER`, and the page redirects to the slash form.

**Reserved segments** (`media`, `trash`) are static `.vue` files, ranked above the dynamic `[item].vue`, so a UUID can never shadow them (REQ-07). Browsing a *file* with a trailing slash yields backend `400` ("cannot browse a file"); the page surfaces a friendly message (EC-04).

**Owner validation (REQ-05):** each page validates `route.params.owner === actingIdentity` in `onMounted` and redirects to `/storage/{actingIdentity}/` on mismatch (mirrors the current `[...path].vue` guard; the backend independently enforces 404).

---

## 6. State & Composables

### 6.1 `useStorageGuard()` (REQ-20, US10)

```typescript
function useStorageGuard() {
  const authController = useAuthController()
  const noAccess = ref(false)

  function check(): string | null {
    if (!authController.canUseStorage()) { noAccess.value = true; return null }
    const actingId = authController.getActingIdentity()
    if (!actingId) { navigateTo('/auth/login'); return null }
    return actingId
  }
  return { noAccess, check }
}
```

Each storage page calls `check()` in `onMounted`; renders `StorageNoAccess` when `noAccess`. No storage API call fires before `check()` passes (AC-33).

### 6.2 `useStorageBrowse(ownerId, folderId?)` (REQ-04)

Owns the browse page state machine and all single-item actions. Stateless beyond the returned refs — no module-global storage state.

```typescript
function useStorageBrowse(options: { ownerId: string; folderId?: string }) {
  const api = useStorageAPI()

  const items = ref<StorageItemSummary[]>([])
  const breadcrumb = ref<BreadcrumbEntry[]>([])
  const childCount = ref(0)
  const nextCursor = ref<string | null>(null)
  const loading = ref(true)
  const loadingMore = ref(false)
  const error = ref<string | null>(null)
  const noAccess = ref(false)

  const filterText = ref('')
  const filteredItems = computed(() => filterItemsByName(items.value, filterText.value))

  const isSelecting = ref(false)
  const selectedIds = ref<Set<string>>(new Set())

  async function load()     // initial/refresh: browseRoot|browseFolder; forbidden→noAccess
  async function loadMore() // next_cursor page; appends
  async function refresh()  // = load()

  // Actions return the raw Result so callers can branch on `code`/`forbidden`;
  // on success they refresh() the listing.
  async function createFolder(name: string): Promise<Result<StorageItemDetail>>
  async function renameItem(itemId: string, name: string): Promise<Result<StorageItemDetail>>
  async function moveItem(itemId: string, parentId: string): Promise<Result<StorageItemDetail>>
  async function trashItem(itemId: string): Promise<Result<StorageItemDetail>>
  async function deleteItem(itemId: string): Promise<Result<void>>       // code==='FOLDER_NOT_EMPTY' → dialog
  async function bulkDelete(ids: string[]): Promise<Result<BulkData>>
  async function bulkMove(ids: string[], parentId: string): Promise<Result<BulkData>>

  function toggleSelect(id: string)
  function clearSelection()
  const selectedCount = computed(() => selectedIds.value.size)

  // optimistic upload tiles merged into the grid
  const pendingUploads = ref<UploadEntry[]>([])
  const displayItems = computed(() => dedupeByItemId([...pendingTiles(pendingUploads.value), ...items.value])) // a pending tile REPLACES its now-indexed twin

  return { ... }
}
```

`load()` maps `forbidden` → `noAccess = true`; other failures → `error`. `loadMore()` appends and preserves the cursor. `deleteItem`/`trashItem` remove the item locally on success, then `refresh()` (optimistic). Bulk actions `refresh()` after success.

**`refresh()` semantics (AC-40/AC-41):** `refresh()` re-fetches and replaces `items` **in place** — it never clears `filterText`, `selectedIds`, or the scroll position, and it never emits a flash-of-empty (keep the previous `items` until the next response lands). Polling therefore only ever *adds* newly-indexed items; it does not jitter the grid.

### 6.3 `useStorageUpload()` (REQ-13..REQ-15, D8)

Stateless upload orchestration over `useStorageAPI` + a direct S3 PUT via XHR (the only browser API exposing upload progress).

```typescript
type UploadStatus = 'uploading' | 'uploaded' | 'processing' | 'error'
interface UploadEntry {
  item_id: string
  name: string
  content_type: string
  size: number
  progress: number        // 0..100
  status: UploadStatus
  error?: string
}

function useStorageUpload() {
  const api = useStorageAPI()

  // XHR PUT to the presigned URL; method-bound PUT, matching Content-Type.
  function putToS3(url: string, contentType: string, file: File, onProgress: (pct: number) => void): Promise<void>

  // validate → createUploads → (caller PUTs each via putToS3)
  async function createIntents(
    files: { parentId?: string; file: File }[],
  ): Promise<Result<UploadIntent[]>>   // aligned to input order, pre-validated

  return { putToS3, createIntents }
}
```

**Upload sequence (lives in `StorageBrowser`, AC-15..AC-20):**

1. Collect `File[]` (input `multiple` or drop). Validate each (`validateUploadName`, `size > 0 && ≤ 5 GB`, ≤ 50 files); invalid → inline message, no request.
2. `content_type = file.type || inferContentType(file.name)`; if still empty, reject that file "Cannot determine file type" (AC-42). The same value is used for intent and PUT.
3. `createIntents(...)` → `{ uploads }`.
4. For each intent, `putToS3(upload_url, content_type, file, onProgress)` (concurrent, browser-native connection limits; ≤ 50 by contract). Update the matching `UploadEntry.progress`. A PUT failure (network, or S3 `403` = expired presigned URL) marks that entry `status:'error'` with retry (AC-41, EC-18).
5. On PUT success, add an optimistic tile (`kind:'FILE'`, no URLs, `status:'uploaded'`) to `pendingUploads` and start the indexing poll.
6. **Indexing poll:** a chained `setTimeout` (3 s → 5 s → 10 s backoff; never `setInterval`, so slow responses can't overlap) calls `refresh()`; for each pending `item_id` now present in `items`, drop its tile (the tile is replaced by the real item — dedupe, AC-41). Stop when all found or **30 s** elapsed; leftover tiles flip to `status:'processing'` (non-error "still processing — refresh" — the PUT succeeded; only indexing lags) with a manual refresh affordance (AC-18). The timer is cleared in `onUnmounted` and on folder change; a `refresh()` failure during polling restarts the poll and never surfaces an error toast.

Tiles render inside the grid from `displayItems`; `ItemCard` shows the progress/processing state.

### 6.4 Pure helpers (`app/utils/storage.ts`, auto-imported)

- `STORAGE_NO_ACCESS_MESSAGE` (kept)
- `filterItemsByName(items, query)` — case-insensitive name substring (AC-32)
- `groupTimelineByDate(items)` → `[{ label, items }]` — group key = local calendar day of `sort_date` (AC-13)
- `validateUploadName(name)` → error string | null (AC-19)
- `inferContentType(fileName)` → MIME fallback by extension

---

## 7. Component Design

### 7.1 `Breadcrumbs.vue` (REQ-09, AC-03)

Props: `ownerId: string`, `breadcrumb: BreadcrumbEntry[]`. Renders "My Storage" → `/storage/{owner}/` then one `ULink` per entry → `/storage/{owner}/{item_id}/`. The final entry is a plain span (current folder). No name is derived from the URL.

### 7.2 `ItemCard.vue` (AC-05, AC-29, AC-17/18)

Props: `item: StorageItemSummary`, `selectable?`, `selected?`, `pending?: { progress, status } | null`. Emits `open(item)`, `toggleSelect(item)`.

- Thumbnail: a plain `<img :src="item.thumbnail_url">` for `Image`/`Video` — **not** `NuxtImg` (which may rewrite signed CloudFront query params); icon fallback otherwise.
- Icons: `FOLDER→folder` (blue), `Image→image` (green), `Video→video` (purple), `Audio→music` (amber), `Document→file-text`, `Unknown→file`.
- Select mode: a checkbox (`aria-checked`) toggles selection.
- Pending: progress bar / "processing" badge over the tile.
- Folder cards navigate; file cards emit `open` → viewer overlay.

### 7.3 `FileViewer.vue` (US2, AC-07..AC-11)

Props: `ownerId`, `itemId: string | null` (null = closed). Emits `close`, `folderDetected(itemId)`.

- On open, calls `useStorageAPI.getItem(ownerId, itemId)`.
- `kind === 'FOLDER'` → emit `folderDetected` (page redirects to slash form).
- Image → inline `<img :src="file_url">` with a loading/error state.
- Non-image → icon + name + size + Download (`file_url` in a temporary anchor, never persisted).
- Info panel renders `media_metadata` by `type` (image dimensions/EXIF/GPS; audio duration/bitrate/sample_rate/artist/title/album; document page_count/author/title).
- Download and image src use the signed `file_url` directly (NFR-05: never stored/logged).

### 7.4 `StorageBrowser.vue` (REQ-09..REQ-19)

Props: `ownerId: string`, `folderId?: string`. Self-contained browse body using `useStorageBrowse` + `useStorageUpload`.

Layout: `Breadcrumbs` → toolbar (search input, "New folder", "Upload", "Select") → grid of `ItemCard` → "Load more" (when `nextCursor`) → `EmptyState` (when empty). Overlays: `FileViewer`, `RenameDialog`, `MoveDialog`, `ConfirmDialog`, `BulkActionBar`.

Interactions:
- Folder click → `navigateTo('/storage/{owner}/{item_id}/')`.
- File click → open `FileViewer` overlay.
- New folder → `RenameDialog`-style input → `createFolder`.
- Rename → context/`RenameDialog` → `renameItem`.
- Move → `MoveDialog` → `moveItem` (or `bulkMove` in select mode).
- Delete → `ConfirmDialog` → `deleteItem`; `code==='FOLDER_NOT_EMPTY'` → dedicated "folder isn't empty" dialog (AC-25).
- Trash → `ConfirmDialog` (folder with `child_count>0` uses the hide-children warning) → `trashItem` (AC-26/28).
- Select mode → `BulkActionBar` → `bulkDelete`/`bulkMove` with per-item result rendering (AC-31).
- Drop onto the page → `useStorageUpload` flow.

### 7.5 `MoveDialog.vue` (AC-23)

Folder picker: fetches folder children via `useStorageAPI.browseRoot`/`browseFolder`, filters `kind === 'FOLDER'`, renders a drill-down list + breadcrumb + "Move here". Emits `select(parentId: string)`, `close` — the destination is always an existing folder `item_id` (there is **no** "move to root": `ROOT#{owner_id}` is not a valid target). Excludes the item being moved (the server also rejects self/descendant with `400`).

### 7.6 `RenameDialog.vue` / `ConfirmDialog.vue` / `BulkActionBar.vue` / `EmptyState.vue` / `StorageSubnav.vue`

Small, single-purpose. `StorageSubnav` renders Browse (`/storage/{owner}/`), Timeline (`/storage/{owner}/media`), Trash (`/storage/{owner}/trash`) with the active route highlighted.

---

## 8. Pages

- **`index.vue`** — `useStorageGuard`; redirect to `/storage/{owner}/` (replace).
- **`[owner]/index.vue`** — `useStorageGuard` + owner validation; `StorageSubnav` (Browse active) + `StorageBrowser(ownerId, folderId=undefined)`.
- **`[owner]/media.vue`** — `useStorageGuard` + owner validation; `StorageSubnav` (Timeline active); fetches `getTimeline`, groups by `sort_date` via `groupTimelineByDate`, infinite scroll on `nextCursor` (scroll sentinel, not a button); clicking a file opens the `FileViewer` overlay (AC-12..AC-14).
- **`[owner]/trash.vue`** — `useStorageGuard` + owner validation; `StorageSubnav` (Trash active); fetches `getTrash`, flat list; per-row `restoreItem` + `deleteItem` (permanent); items are not clickable/previewable (AC-27).
- **`[owner]/[item].vue`** — `useStorageGuard` + owner validation; branch on `route.path.endsWith('/')` (folder → `StorageBrowser`; no-slash → `FileViewer` + redirect on `folderDetected`) (REQ-06).

---

## 9. Error Handling (REQ-21, US10)

| Signal | Source | UI |
|---|---|---|
| `forbidden: true` | HTTP 403 (status, not body) | `StorageNoAccess` |
| `code === 'NOT_FOUND'` | 404 | "not found" message — never forbidden |
| `code === 'FOLDER_NOT_EMPTY'` | 409 | dedicated "folder isn't empty" dialog |
| `code === 'BAD_REQUEST'` | 400 | surface `error.message` (e.g. move-into-self, bad name) |
| `INTERNAL_ERROR` (500) | envelope `message` | generic error with the message (+ optional `requestId` for support) |
| `SERVICE_UNAVAILABLE` (503) | envelope `message` | "Storage is temporarily unavailable" + retry |
| `UNAUTHORIZED` (401) | token expired | surface the message; the next navigation triggers the Route Guard re-auth (no auto-logout side effect in `fetchAPI`) |
| other `4xx/5xx` | envelope `message` | generic error with the API message |

Signed URLs and tokens are never logged or persisted (NFR-05).

---

## 10. Testing Strategy (D12, NFR-02)

### 10.1 Deterministic Cypress with `cy.intercept` (existing infra)

Storage is client-rendered and entitlement-gated, so E2E uses a **fake ID token** injected via `cy.visit(..., { onBeforeLoad })` — `jwtDecode` only decodes (it never verifies a signature), so a hand-crafted base64url payload with `{ exp: future, email_verified: true, acting_identity: OWNER_ID, entitlements: ['storage'] }` passes the Route Guard and `canUseStorage()`.

```typescript
const OWNER_ID = '550e8400-e29b-41d4-a716-446655440000'
const token = () => {
  const payload = btoa(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + 3600,
    email_verified: true,
    acting_identity: OWNER_ID,
    entitlements: ['storage'],
  })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `e30.${payload}.sig`
}

beforeEach(() => {
  cy.intercept('**/storage/**', { /* per-spec fixture */ })
  cy.visit(`/storage/${OWNER_ID}/`, { onBeforeLoad: (win) => win.localStorage.setItem('id_token', token()) })
})
```

Specs (each stubs its endpoints, asserts UI only):

- `storage-browse.cy.ts` — root/folder render, breadcrumb, folder navigation, load-more, thumbnail-vs-icon fallback, search filter.
- `storage-viewer.cy.ts` — detail fetch, image inline, `media_metadata` panel (image/audio/document fixtures), download href.
- `storage-timeline-trash.cy.ts` — date grouping, infinite scroll append, trash list, restore.
- `storage-actions.cy.ts` — new folder, rename, move (dialog), delete (incl. `409` dialog), trash, bulk delete/move with per-item results.
- `storage-errors.cy.ts` — 403→no-access, 404→not found, 409→folder-not-empty.

**Real-backend integration (upload→S3→visible, signed-URL expiry, actual metadata) is manual dev verification** — it cannot be reliably automated without seeded infra + credentials (against OIDC stance). Documented as a checklist.

### 10.2 Type gates

`npx vue-tsc --noEmit`, `npx tsc --noEmit -p cypress/tsconfig.json`, `npm run build`, and `npm run generate` (the deploy artifact) must all pass.

---

## 11. Documentation Update Plan (REQ-DOCS-01..03)

- **Website `CONTEXT.md`** — rewrite the Storage section (§Storage, Storage Item, File Viewer, No-access state) to the v2 model: id-based URLs, `item_id`/`kind`, timeline, trash, upload. Add terms as needed (`Timeline`, `Trash`, `Upload Intent`, `Signed URL` already canonically defined cross-domain; reference them).
- **Website `AGENTS.md`** — update Directory Notes / Page Routing (nested `[owner]/...` routes), Known Debt (Cypress fake-token technique if it becomes a standing pattern), and the Testing note.
- **Cross-domain `CONTEXT.md`/`TODO.md`** — the Storage Service description is already v2-correct; only touch if a term or open item shifts (e.g. retire any remaining "website storage is path-based" phrasing). Otherwise leave untouched.

---

## 12. Key Design Decisions (implementation-level)

| # | Decision | Rationale |
|---|----------|-----------|
| d1 | Nested route files mirror the backend (no catch-all) | Static `media`/`trash` beat `[item]`; trailing slash preserved in `route.path` (verified) |
| d2 | Remove `useStorageController` | Cookie logic gone; the rest was passthrough — `useStorageAPI` + `useStorageBrowse`/`useStorageUpload` replace it |
| d3 | File viewer is an overlay (no route change on click) | Matches current UX; deep-link to no-slash form still works |
| d4 | Browse uses "Load more"; timeline uses infinite scroll | Matches existing browse UX and the handover's explicit timeline request |
| d5 | Optimistic tile merged into the grid via `pendingUploads` | Single grid; progress/processing state lives on `ItemCard` |
| d6 | `Result<T>` gains `code?` only (not a new result type) | Backward-compatible; follows the `forbidden?` precedent |
| d7 | Timeline groups by local calendar day of `sort_date` | Personal photo library; `sort_date` (capture-date fallback) is the grouping key per contract |
| d8 | `signUrls` is **not built** (deferred) | In-scope pages already receive signed URLs; no speculative dead code (YAGNI) |
| d9 | Upload indexing poll uses chained `setTimeout` with backoff (3→5→10 s), not `setInterval` | Prevents overlapping slow responses; bounded dev-backend load |
| d10 | Signed thumbnails/`file_url` render via plain `<img>`, never `NuxtImg` | `@nuxt/image` may rewrite signed CloudFront query params (invalidating signatures) |
| d11 | Move destination is always an existing folder `item_id` (no "move to root") | `ROOT#{owner_id}` is synthetic — the backend cannot reparent to it |

---

## 13. Traceability

| Requirement | Design artifact |
|-------------|-----------------|
| REQ-01 | §3 (types) |
| REQ-02 | §3 (`Result<T>`), §12 d6 |
| REQ-03 | §4 (`useStorageAPI`) |
| REQ-04 | §6.2, §6.3, §12 d2 |
| REQ-05..08 | §5, §8 (routing/pages) |
| REQ-09..10 | §6.2, §7.4 |
| REQ-11 | §7.3 |
| REQ-12 | §8 (media.vue), §6.4 |
| REQ-13..15 | §6.3, §7.4 |
| REQ-16 | §6.2, §7.4, §7.5, §7.6 |
| REQ-17 | §6.2, §7.4 |
| REQ-18 | §6.2, §7.4, §7.6 |
| REQ-19 | §6.2, §6.4 |
| REQ-20..21 | §6.1, §9 |
| REQ-22 | §7.3, §9 |
| REQ-CLEANUP-01..05 | §2 (file structure), §12 d2 |
| REQ-DOCS-01..03 | §11 |
| NFR-01..10 | §2, §6.4, §9, §10 |
