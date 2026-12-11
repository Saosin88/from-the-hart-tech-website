# From The Hart Tech Website — Domain Glossary

> Canonical terms specific to the website. Extends [master CONTEXT.md](../CONTEXT.md).
> Code conventions: [AGENTS.md](./AGENTS.md).

---

## Visitors

### Anonymous

A person browsing the website without being authenticated. Can view public pages: landing page, about, blog, and projects.

- _Avoid:_ "unauthenticated user", "guest"
- _Relationships:_ An **Anonymous** visitor may authenticate to become a **Principal**.

### Principal

The authenticated cryptographic entity — *who you are* after logging in. Defined in the master CONTEXT.md; repeated here because the website is the primary consumer.

- _Avoid:_ "user", "authenticated user"
- _Relationships:_ A **Principal** may act as one or more **Identities** (many-to-many planned for the future). Currently a **Principal** is linked to exactly one **Identity** — created automatically during registration by the **Auth** service.

---

## Content

### Blog Post

A long-form article written by Sheldon, stored as Markdown and rendered via Nuxt Content. Each post has a title, description, date, keywords, image, and SEO metadata.

- _Avoid:_ "article", "post" (ambiguous in a CMS context)
- _Relationships:_ **Blog Post**s are queried and displayed via blog components.

### Blog Post Summary

A lightweight view of a **Blog Post** — path, title, description, date, keywords, image — used in list/card layouts.

- _Relationships:_ A **Blog Post Summary** is a projection of a **Blog Post**.

### Repository

A public Git-hosted repository displayed on the `/projects` page. Fetched via the **Projects Service** through the **API Gateway**. Canonical domain definition in [Projects CONTEXT.md](../from-the-hart-projects/CONTEXT.md).

- _Avoid:_ "project" when referring to a GitHub repo
- _Relationships:_ Displayed by the repository list component. Fetched via the **API Gateway** → **Projects Service**.

### Work Project

An enterprise project from Sheldon's professional history, displayed as static content. Not fetched from any backend service.

- _Avoid:_ "project" (collides with **Repository**)
- _Relationships:_ Rendered on the About page.

---

## Storage

### Storage

The id-based file browser over the **Storage Service**'s v2 contract. Every page is owner-scoped — `/storage/{owner_id}/`, `/storage/{owner_id}/{item_id}/`, `/storage/{owner_id}/media`, `/storage/{owner_id}/trash` — where `owner_id` is the acting **Identity** UUID (never a Principal UID). Names never live in the URL; the **Breadcrumb** comes from the API.

- _Avoid:_ "file manager", path-addressed URLs (`/storage/{owner_id}/{path}`)
- _Relationships:_ Lists **Storage Item**s for one **Identity**. Protected by the **Route Guard** and gated by `canUseStorage()`.

### Storage Item

A single **ITEM** in the storage domain — a file or a folder, discriminated by `kind: "FILE" | "FOLDER"` and identified by a stable `item_id` (UUIDv4) that never changes on rename or move.

- _Avoid:_ "resource", "object" (S3-level terms), path-derived ids
- _Relationships:_ Listed by **Storage**, **Timeline** and **Trash**. Clicking a folder navigates to `/storage/{owner_id}/{item_id}/`; clicking a file opens the **File Viewer**.

### Thumbnail State

`thumbnail_state` on every **Storage Item**: `READY` (a `thumbnail_url` accompanies it), `PENDING` (a derivative is still being generated) or `NONE` (there never will be one — folders, and sources ≤512 px on both edges, which the service deliberately does not derive). Browse cards prefer `thumbnail_url` and fall back to the full-size `file_url` when `NONE` (an image whose derivative will never exist), while `PENDING` shows the type icon until a reload brings the derivative; the **Timeline** always uses the full-size `file_url`, so a missing derivative never means a placeholder there. The website never polls for a thumbnail.

- _Avoid:_ `thumbnail_ready` (removed from the wire)
- _Relationships:_ Describes a **Storage Item**; supplies or withholds its thumbnail **Signed URL**.

### Bulk Action

One `POST /storage/bulk` for many items, returning per-item `{ item_id, status, error }` results that the website renders **verbatim**: `move` (with a batch-wide target), `trash`, `restore` and `delete`. Attached to the selection bar in **Storage** and to selection mode in **Trash**, both of which offer Select all (visible, filtered, already-loaded items only). A per-item failure — including `409 FOLDER_NOT_EMPTY` — arrives inside a `200`, so the client never pre-validates; a selection larger than the service's 25-id request shape is simply sent as several batches whose results are merged.

- _Avoid:_ "batch job", client-side eligibility checks
- _Relationships:_ Acts on **Storage Item**s selected in **Storage** or **Trash**; `delete` is irreversible, `trash`/`restore` are idempotent.

### Breadcrumb

Ancestor chain (`item_id` + `name`) returned by a browse response, rendered by `StorageBreadcrumbs`. The website never derives a crumb name from the URL.

- _Avoid:_ "path" (the URL carries ids, not names)

### Timeline

The flat, newest-first view of images and videos at `/storage/{owner_id}/media`, grouped into date headers by `sort_date` (EXIF capture date, else upload date) and paginated by infinite scroll. Tiles are justified rows — Google Photos' rules — sized to each image's real aspect ratio, measured on load from the full-size `file_url`: rows are flush with the container, share one height, never crop, keep an under-filled final row at the standard height, and are not limited to items that have a thumbnail.

- _Relationships:_ Renders **Storage Item**s; a **Signed URL** supplies each image.

### Trash

Soft-deleted **Storage Item**s at `/storage/{owner_id}/trash`, newest-deleted first. Items are restore-or-delete only — never previewed — and are permanently deleted 30 days after trashing. Trashing a non-empty folder is refused (`409 FOLDER_NOT_EMPTY`): empty it first. Both trash-wide actions loop while the response reports `truncated`: "Empty trash" purges everything, "Restore all" puts everything back. Selection mode restores the checked items in one `POST /storage/bulk`.

- _Avoid:_ "recycle bin"

### File Viewer

The overlay that renders one file from the item-detail endpoint: the image inline via its **Signed URL** (other media as a download card) plus the extracted `media_metadata` (image dimensions/EXIF/GPS, audio duration/bitrate/tags, document page count/author).

- _Relationships:_ Displays one **Storage Item** at a time. Opening it fires the detail request; list pages never do.

### Upload Intent

An API-validated record returned by `POST /storage/uploads` that carries a presigned S3 `PUT` URL and the **normalized content type** that URL is signed against. The website sends each file's own `File.type` in the request, then PUTs the bytes with the response's `content_type` — never its own guess — straight to S3 (XHR, so progress is observable), never through the **API Gateway**. One shared poll then watches the target folder's listing until the indexed **Storage Item** appears.

- _Avoid:_ "upload token", client-side MIME inference
- _Relationships:_ Created and driven by `useStorageUploadQueue`; the resulting item is a **Storage Item**.

### Signed URL

The per-file CloudFront URL that is the only way to read bytes: `file_url` (the image the **File Viewer** shows, and what **Timeline** tiles are sized from), `thumbnail_url` (a **Thumbnail State** of `READY`), `download_url` (an attachment, with the filename the service derived). A bearer token: never persisted, logged, or cached, never rewritten by `NuxtImg`, and never assembled client-side; re-fetched when it expires.

- _Avoid:_ "presigned URL" when referring to reads (that term is reserved for the upload **PUT**)

### No-access state

The "You don't have access to storage" UI rendered by the **Storage** pages when the current **Principal** lacks the `"storage"` **Entitlement**, or when a storage call returns 403.

- _Avoid:_ "403 page", "forbidden state"
- _Relationships:_ Rendered by `StorageNoAccess`. Triggered when `canUseStorage()` is false or `useStorageAPI` returns `forbidden: true`. UX only — a 404 renders a not-found message and never this state.

---

## Authentication

### ID Token

A short-lived OpenID Connect JWT issued after login or registration. Decoded client-side to extract identity claims. Sent with API requests through the **API Gateway** — effectively serving the access token role in this architecture. Persisted in `localStorage['id_token']` plus an in-memory `ref` in `useAuthController`; cross-tab changes sync via the window `storage` event (the browser's Web Storage API — unrelated to the **Storage** domain), assuming one **Principal** per origin. Carries the `entitlements` claim that drives **Storage** visibility.

- _Avoid:_ "access token" (this is an OpenID Connect ID Token, even though it's used to access resources)
- _Relationships:_ Issued by the **Auth Service**. Validated by the **Route Guard** before granting access to protected pages. Renewed silently by the **Refresh Token**.

### Entitlement

A **Principal**-level capability string (e.g. `"storage"`) carried as the top-level `entitlements: string[]` JWT claim; absent claim == empty. Grants UI access only — the backend services remain the authoritative gate.

- _Avoid:_ "permission", "role" (role-based access is a separate, deferred concept)
- _Relationships:_ Read client-side via `getEntitlements()`. `canUseStorage()` is the single source of truth for **Storage** UI gating.

### Refresh Token

A long-lived token issued when the **Principal** opts for persistent sessions. Used by the **Route Guard** to silently renew an expired **ID Token** without requiring the **Principal** to re-enter credentials.

- _Relationships:_ Issued by the **Auth Service**. Consumed during the **Route Guard** check.
- _Avoid:_ "session token" (ambiguous)

### Verification Token

A one-time-use token delivered via email link. Used for two flows: email verification and password reset.

- _Avoid:_ "reset token", "email token" (both are the same mechanism)

### Turnstile Token

A challenge token that prevents bot automation of authentication endpoints.

- _Relationships:_ Validated by the **API Gateway** before the request reaches the **Auth Service**.

---

## Navigation

### Route Guard

The mechanism that intercepts navigation to protected pages for **Anonymous** visitors. Redirects to login with the original path as a redirect parameter. Also handles **ID Token** validation, silent renewal via **Refresh Token**, and email verification checks. Authentication-only by design: it contains no entitlement logic — **Storage** access gating is a page-level concern (`canUseStorage()`).

- _Avoid:_ "auth middleware" (implementation detail)
- _Relationships:_ Protects pages that require a **Principal**.

---

## Flagged Ambiguities

- **Identity view replaced `/user/profile` (resolved):** The `/identity/{id}` pages now serve the **Identity** view, backed by the **Identity** service. → See [TODO.md](../TODO.md#16-website--build-userprofile-into-identity-view) (marked done).
