import type { StorageErrorCode } from '~/app/types/storage'

/**
 * Single source of truth for the Storage no-access copy, shared by the
 * no-access component and the storage API's 403 branch so the two cannot drift.
 * UX only — the Storage service's 403 remains the authoritative gate.
 */
export const STORAGE_NO_ACCESS_MESSAGE = 'You don\'t have access to storage'

/** The server's code set is open; these are the ones the UI branches on. */
export const FOLDER_NOT_EMPTY: StorageErrorCode = 'FOLDER_NOT_EMPTY'

/** Request-shape limit of `POST /storage/bulk` (mirrors the service's `MAX_BULK_ITEMS`). */
export const MAX_BULK_ITEMS = 25

/**
 * Splits ids into request-sized batches. Only the request shape is bounded here —
 * every per-item decision stays with the service.
 */
export function chunkForBulk<T>(items: T[]): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += MAX_BULK_ITEMS) {
    chunks.push(items.slice(index, index + MAX_BULK_ITEMS))
  }
  return chunks
}

/** Client-side filter over the already-loaded page; never fires a request. */
export function filterItemsByName<T extends { name: string }>(items: T[], query: string): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return items
  return items.filter(item => item.name.toLowerCase().includes(needle))
}

export interface TimelineDateGroup<T> {
  label: string
  items: T[]
}

/** Groups a flat newest-first timeline into local-calendar-day buckets keyed by `sort_date`. */
export function groupTimelineByDate<T extends { sort_date: number }>(items: T[]): TimelineDateGroup<T>[] {
  const groups = new Map<string, TimelineDateGroup<T>>()

  for (const item of items) {
    const date = new Date(item.sort_date)
    // Local calendar day, not UTC: a personal library is grouped by the day it felt like.
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`

    const group = groups.get(key)
    if (group) {
      group.items.push(item)
    } else {
      groups.set(key, {
        label: date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }),
        items: [item],
      })
    }
  }

  return [...groups.values()]
}

/** Contract limits for a single upload name (mirrors the backend's single-segment rule). */
export function validateUploadName(name: string): string | null {
  if (!name) return 'File name is required'
  if (name.length > 255) return 'File name must be 255 characters or fewer'
  if (name.includes('/') || name.includes('\\')) return 'File name cannot contain slashes'
  if (name.startsWith('.')) return 'File name cannot start with a dot'
  if (name.trim() !== name) return 'File name cannot start or end with whitespace'
  return null
}


/** Upload contract: size > 0 and ≤ 5 GB (single PUT). */
export function validateUploadSize(size: number): string | null {
  if (size <= 0) return 'File is empty'
  if (size > 5 * 1024 * 1024 * 1024) return 'File exceeds the 5 GB limit'
  return null
}
