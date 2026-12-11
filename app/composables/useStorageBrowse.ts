import type { Result } from '~/app/types/common'
import type {
  BreadcrumbEntry,
  BrowseData,
  BulkData,
  BulkItemResult,
  BulkRequest,
  MoveTarget,
  StorageItemDetail,
  StorageItemSummary,
} from '~/app/types/storage'

/**
 * Browse page state machine for one folder: listing, pagination, client-side
 * filter, selection and the single-item/bulk mutations that follow them.
 * Actions return the raw `Result` so callers can branch on `code`/`forbidden`.
 */
export function useStorageBrowse(options: { ownerId: string; folderId?: string }) {
  const api = useStorageAPI()

  const items = ref<StorageItemSummary[]>([])
  const breadcrumb = ref<BreadcrumbEntry[]>([])
  const nextCursor = ref<string | null>(null)
  const loading = ref(true)
  const loadingMore = ref(false)
  const error = ref<string | null>(null)
  const errorCode = ref<string | undefined>(undefined)
  const noAccess = ref(false)

  const filterText = ref('')
  const filteredItems = computed(() => filterItemsByName(items.value, filterText.value))

  const isSelecting = ref(false)
  const selectedIds = ref<Set<string>>(new Set())
  const selectedCount = computed(() => selectedIds.value.size)

  function fetchPage(cursor?: string): Promise<Result<BrowseData>> {
    const params = cursor ? { cursor } : undefined
    return options.folderId
      ? api.browseFolder(options.ownerId, options.folderId, params)
      : api.browseRoot(options.ownerId, params)
  }

  /** A 403 anywhere means entitlement loss, not a per-item failure. */
  function track<T>(result: Result<T>): Result<T> {
    if (!result.success && result.forbidden) {
      noAccess.value = true
    }
    return result
  }

  function apply(data: BrowseData) {
    items.value = data.items ?? []
    breadcrumb.value = data.breadcrumb ?? []
    nextCursor.value = data.next_cursor ?? null
  }

  async function load(): Promise<Result<BrowseData>> {
    loading.value = true
    error.value = null
    errorCode.value = undefined

    const result = track(await fetchPage())
    loading.value = false

    if (result.success) {
      apply(result.data)
    } else if (!result.forbidden) {
      error.value = result.error
      errorCode.value = result.code
    }

    return result
  }

  /**
   * Replaces the listing without a spinner or an empty flash, so an upload poll
   * can refresh the grid without disturbing scroll, filter or selection.
   */
  async function refresh(refreshOptions: { silent?: boolean } = {}): Promise<Result<BrowseData>> {
    const result = track(await fetchPage())

    if (result.success) {
      apply(result.data)
    } else if (!result.forbidden && !refreshOptions.silent) {
      error.value = result.error
      errorCode.value = result.code
    }

    return result
  }

  async function loadMore(): Promise<Result<BrowseData>> {
    if (!nextCursor.value || loadingMore.value) {
      return { success: false, error: 'No more items' }
    }

    loadingMore.value = true
    // Cursor is opaque — pass it back verbatim.
    const result = track(await fetchPage(nextCursor.value))
    loadingMore.value = false

    if (result.success) {
      items.value = [...items.value, ...(result.data.items ?? [])]
      nextCursor.value = result.data.next_cursor ?? null
    } else if (!result.forbidden) {
      error.value = result.error
      errorCode.value = result.code
    }

    return result
  }

  function removeLocally(itemId: string) {
    items.value = items.value.filter(item => item.item_id !== itemId)
    toggleSelectOff(itemId)
  }

  async function createFolder(name: string): Promise<Result<StorageItemDetail>> {
    const request = options.folderId ? { parent_id: options.folderId, name } : { name }
    const result = track(await api.createFolder(request))
    if (result.success) await refresh()
    return result
  }

  async function renameItem(itemId: string, name: string): Promise<Result<StorageItemDetail>> {
    const result = track(await api.updateItem(options.ownerId, itemId, { name }))
    if (result.success) await refresh()
    return result
  }

  async function moveItem(itemId: string, target: MoveTarget): Promise<Result<StorageItemDetail>> {
    const result = track(await api.updateItem(options.ownerId, itemId, target))
    if (result.success) await refresh()
    return result
  }

  async function trashItem(itemId: string): Promise<Result<StorageItemDetail>> {
    const result = track(await api.trashItem(options.ownerId, itemId))
    if (result.success) {
      removeLocally(itemId)
      await refresh()
    }
    return result
  }

  async function deleteItem(itemId: string): Promise<Result<void>> {
    const result = track(await api.deleteItem(options.ownerId, itemId))
    if (result.success) {
      removeLocally(itemId)
      await refresh()
    }
    return result
  }

  /**
   * One bulk action over any number of ids. The service caps each request, so the
   * results of every batch are merged and returned as one list; a failed batch
   * aborts with the server's error (batches already applied stay applied).
   */
  async function runBulk(action: BulkRequest, itemIds: string[]): Promise<Result<BulkData>> {
    const results: BulkItemResult[] = []

    for (const items of chunkForBulk(itemIds)) {
      const result = track(await api.bulk({ ...action, items }))
      if (!result.success) return result
      results.push(...result.data.results)
    }

    clearSelection()
    await refresh()
    return { success: true, data: { results } }
  }

  function bulkDelete(itemIds: string[]): Promise<Result<BulkData>> {
    return runBulk({ action: 'delete', items: [] }, itemIds)
  }

  function bulkTrash(itemIds: string[]): Promise<Result<BulkData>> {
    return runBulk({ action: 'trash', items: [] }, itemIds)
  }

  function bulkMove(itemIds: string[], target: MoveTarget): Promise<Result<BulkData>> {
    return runBulk({ action: 'move', items: [], ...target }, itemIds)
  }

  function toggleSelect(itemId: string) {
    const next = new Set(selectedIds.value)
    if (next.has(itemId)) {
      next.delete(itemId)
    } else {
      next.add(itemId)
    }
    selectedIds.value = next
  }

  function toggleSelectOff(itemId: string) {
    if (!selectedIds.value.has(itemId)) return
    const next = new Set(selectedIds.value)
    next.delete(itemId)
    selectedIds.value = next
  }

  function clearSelection() {
    selectedIds.value = new Set()
    isSelecting.value = false
  }

  return {
    items,
    breadcrumb,
    nextCursor,
    loading,
    loadingMore,
    error,
    errorCode,
    noAccess,
    filterText,
    filteredItems,
    isSelecting,
    selectedIds,
    selectedCount,
    load,
    refresh,
    loadMore,
    createFolder,
    renameItem,
    moveItem,
    trashItem,
    deleteItem,
    bulkDelete,
    bulkTrash,
    bulkMove,
    toggleSelect,
    clearSelection,
  }
}
