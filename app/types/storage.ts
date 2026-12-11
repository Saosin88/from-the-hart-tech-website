export type ItemKind = 'FILE' | 'FOLDER'

export type MediaType = 'Image' | 'Video' | 'Audio' | 'Document' | 'Unknown' | 'Folder'

/** `thumbnail_url` is present only when READY; PENDING and NONE render identically. */
export type ThumbnailState = 'PENDING' | 'READY' | 'NONE'

/** Codes the website branches on. `Result.code` stays open — the server set grows. */
export type StorageErrorCode = 'FORBIDDEN' | 'FOLDER_NOT_EMPTY' | 'BAD_REQUEST' | 'NOT_FOUND' | 'UNAUTHORIZED'

export interface BreadcrumbEntry {
  item_id: string
  name: string
}

/** List-level shape returned by browse, timeline and trash. */
export interface StorageItemSummary {
  item_id: string
  kind: ItemKind
  name: string
  size_bytes: number
  media_type: MediaType
  /** Omitted for folders. Never branch on it — use `kind`. */
  content_type?: string
  /** Epoch milliseconds. */
  created_date: number
  /** Epoch milliseconds — capture date fallback upload date. */
  sort_date: number
  thumbnail_state: ThumbnailState
  thumbnail_url?: string
  /** Inline rendering only. */
  file_url?: string
  /** Service-derived download link; absent when signing fails. */
  download_url?: string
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
  /** May be `ROOT#{owner_id}` for items at the library root. */
  parent_id: string
  kind: ItemKind
  name: string
  size_bytes: number
  media_type: MediaType
  /** Omitted for folders. */
  content_type?: string
  created_date: number
  sort_date: number
  trash: boolean
  thumbnail_state: ThumbnailState
  media_metadata?: MediaMetadata
  thumbnail_url?: string
  file_url?: string
  download_url?: string
}

export interface PageParams {
  limit?: number
  cursor?: string
}

export interface UploadFileRequest {
  parent_id?: string
  name: string
  content_type: string
  size: number
}

export interface UploadIntent {
  item_id: string
  upload_url: string
  /** Normalized by the service; the presigned PUT is signed against it. */
  content_type: string
  expires_at: number
}

export interface UploadsData {
  uploads: UploadIntent[]
}

export interface CreateFolderRequest {
  parent_id?: string
  name: string
}

export interface RenameRequest {
  name?: string
  parent_id?: string
  move_to_root?: boolean
}

export type BulkAction = 'delete' | 'move' | 'trash' | 'restore'

export interface BulkRequest {
  action: BulkAction
  items: string[]
  /** Move target. `trash`/`restore` ignore it. */
  parent_id?: string
  move_to_root?: boolean
}

/** `move_to_root` and `parent_id` are mutually exclusive by construction. */
export type MoveTarget = { move_to_root: true } | { parent_id: string }

/** One item that could not be purged or restored; the rest of the batch still completes. */
export interface PurgeFailure {
  item_id: string
  error: string
}

/** Counts are per-call; `truncated` means the page budget ran out — call again. */
export interface PurgeData {
  deleted: number
  failed: PurgeFailure[]
  truncated: boolean
}

/** Inverse of `PurgeData`, same per-call semantics. */
export interface RestoreData {
  restored: number
  failed: PurgeFailure[]
  truncated: boolean
}

export interface BulkItemResult {
  item_id: string
  status: 'ok' | 'failed'
  error?: string
}

export interface BulkData {
  results: BulkItemResult[]
}
