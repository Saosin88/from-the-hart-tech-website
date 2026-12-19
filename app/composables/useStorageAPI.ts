import type { Result } from '~/app/types/common'
import { correlatedFetch } from '../utils/fetch'
import type {
  BrowseData,
  BulkData,
  BulkRequest,
  CreateFolderRequest,
  PageParams,
  PurgeData,
  RenameRequest,
  RestoreData,
  StorageErrorCode,
  StorageItemDetail,
  TimelineData,
  UploadFileRequest,
  UploadsData,
} from '~/app/types/storage'

// The server's code set is open; this one is set client-side by `fetchAPI`.
const FORBIDDEN: StorageErrorCode = 'FORBIDDEN'

export function useStorageAPI() {
  const config = useRuntimeConfig()
  const baseUrl = config.public.fromTheHartAPIBaseUrl
  const authController = useAuthController()

  async function fetchAPI<T>(path: string, options: RequestInit = {}): Promise<Result<T>> {
    try {
      const idToken = authController.getIdToken()

      const response = await correlatedFetch(`${baseUrl}/${path}`, {
        ...options,
        method: options.method ?? 'GET',
        headers: {
          ...(idToken && { Authorization: `Bearer ${idToken}` }),
          ...(options.headers ?? {}),
        },
      })

      // 403 is the authoritative FORBIDDEN gate — status-based, never body-parsed.
      if (response.status === 403) {
        return { success: false, error: STORAGE_NO_ACCESS_MESSAGE, forbidden: true, code: FORBIDDEN }
      }

      if (response.status === 204) {
        return { success: true, data: undefined as T }
      }

      if (!response.ok) {
        let message = 'Request failed. Please try again.'
        let code: string | undefined
        try {
          const body = await response.json()
          code = body?.error?.code
          message = body?.error?.message || message
        } catch {
          message = `Request failed with status ${response.status}`
        }
        return { success: false, error: message, code }
      }

      const body = await response.json()
      return { success: true, data: body.data as T }
    } catch (error) {
      if (error instanceof TypeError) {
        return { success: false, error: 'Network error. Please check your connection.' }
      }
      return { success: false, error: 'An unexpected error occurred. Please try again later.' }
    }
  }

  function withParams(path: string, params?: PageParams): string {
    if (!params) return path

    const search = new URLSearchParams()
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    if (params.cursor) search.set('cursor', params.cursor)

    const query = search.toString()
    return query ? `${path}?${query}` : path
  }

  function jsonBody(method: string, body: unknown): RequestInit {
    return {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  }

  function browseRoot(ownerId: string, params?: PageParams): Promise<Result<BrowseData>> {
    return fetchAPI<BrowseData>(withParams(`storage/${ownerId}`, params))
  }

  function browseFolder(ownerId: string, folderId: string, params?: PageParams): Promise<Result<BrowseData>> {
    return fetchAPI<BrowseData>(withParams(`storage/${ownerId}/${folderId}/`, params))
  }

  function getItem(ownerId: string, itemId: string): Promise<Result<StorageItemDetail>> {
    return fetchAPI<StorageItemDetail>(`storage/${ownerId}/${itemId}`)
  }

  function getTimeline(ownerId: string, params?: PageParams): Promise<Result<TimelineData>> {
    return fetchAPI<TimelineData>(withParams(`storage/${ownerId}/media`, params))
  }

  function getTrash(ownerId: string, params?: PageParams): Promise<Result<TimelineData>> {
    return fetchAPI<TimelineData>(withParams(`storage/${ownerId}/trash`, params))
  }

  function createUploads(files: UploadFileRequest[]): Promise<Result<UploadsData>> {
    return fetchAPI<UploadsData>('storage/uploads', jsonBody('POST', { files }))
  }

  function createFolder(request: CreateFolderRequest): Promise<Result<StorageItemDetail>> {
    return fetchAPI<StorageItemDetail>('storage/folders', jsonBody('POST', request))
  }

  function updateItem(ownerId: string, itemId: string, request: RenameRequest): Promise<Result<StorageItemDetail>> {
    return fetchAPI<StorageItemDetail>(`storage/${ownerId}/${itemId}`, jsonBody('PATCH', request))
  }

  function deleteItem(ownerId: string, itemId: string): Promise<Result<void>> {
    return fetchAPI<void>(`storage/${ownerId}/${itemId}`, { method: 'DELETE' })
  }

  function trashItem(ownerId: string, itemId: string): Promise<Result<StorageItemDetail>> {
    return fetchAPI<StorageItemDetail>(`storage/${ownerId}/${itemId}/trash`, { method: 'POST' })
  }

  function restoreItem(ownerId: string, itemId: string): Promise<Result<StorageItemDetail>> {
    return fetchAPI<StorageItemDetail>(`storage/${ownerId}/${itemId}/restore`, { method: 'POST' })
  }

  function bulk(request: BulkRequest): Promise<Result<BulkData>> {
    return fetchAPI<BulkData>('storage/bulk', jsonBody('POST', request))
  }

  /** Always 200; per-item failures ride in `failed[]`, and `truncated` means call again. */
  function purgeTrash(ownerId: string): Promise<Result<PurgeData>> {
    return fetchAPI<PurgeData>(`storage/${ownerId}/trash/purge`, { method: 'POST' })
  }

  /** Inverse of `purgeTrash`, same always-200/`failed[]`/`truncated` contract. */
  function restoreTrash(ownerId: string): Promise<Result<RestoreData>> {
    return fetchAPI<RestoreData>(`storage/${ownerId}/trash/restore`, { method: 'POST' })
  }

  return {
    browseRoot,
    browseFolder,
    getItem,
    getTimeline,
    getTrash,
    createUploads,
    createFolder,
    updateItem,
    deleteItem,
    trashItem,
    restoreItem,
    bulk,
    purgeTrash,
    restoreTrash,
  }
}
