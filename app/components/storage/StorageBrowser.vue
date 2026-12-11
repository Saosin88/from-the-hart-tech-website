<template>
  <StorageNoAccess v-if="noAccess" />

  <div v-else @dragover.prevent @drop.prevent="handleDrop">
    <StorageBreadcrumbs :owner-id="ownerId" :breadcrumb="breadcrumb" />

    <div class="mb-4 flex flex-wrap items-center gap-2">
      <UInput
        v-model="filterText"
        icon="lucide:search"
        placeholder="Filter by name"
        aria-label="Filter items by name"
        class="w-full sm:w-64"
      />

      <UButton icon="lucide:folder-plus" color="neutral" variant="outline" @click="openNewFolder">
        New folder
      </UButton>

      <UButton icon="lucide:upload" color="neutral" variant="outline" @click="triggerUpload"> Upload </UButton>

      <input ref="fileInput" type="file" multiple class="hidden" @change="handleFileInput" />

      <UButton
        :icon="isSelecting ? 'lucide:x' : 'lucide:check-square'"
        :color="isSelecting ? 'primary' : 'neutral'"
        variant="outline"
        :aria-pressed="isSelecting"
        @click="toggleSelectMode"
      >
        {{ isSelecting ? 'Done' : 'Select' }}
      </UButton>
    </div>

    <div v-if="error" class="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
      <div class="flex items-center">
        <UIcon name="lucide:alert-circle" class="w-5 h-5 text-red-600 dark:text-red-400 mr-2" aria-hidden="true" />
        <p class="text-red-800 dark:text-red-200">{{ error }}</p>
      </div>
    </div>

    <StorageBulkActionBar
      v-if="isSelecting"
      :count="selectedCount"
      :total="filteredItems.length"
      :all-selected="allVisibleSelected"
      @select-all="toggleSelectAll"
      @move="bulkMoveOpen = true"
      @trash="bulkTrashOpen = true"
      @delete="bulkDeleteOpen = true"
      @cancel="clearSelection"
    />

    <div v-if="bulkResults.length" class="mb-4 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700" role="status">
      <div class="mb-2 flex items-center justify-between">
        <p class="text-sm font-medium text-neutral-900 dark:text-neutral-100">Bulk results</p>
        <UButton size="xs" color="neutral" variant="ghost" @click="bulkResults = []">Dismiss</UButton>
      </div>
      <ul class="space-y-1 text-sm">
        <li v-for="entry in bulkResults" :key="entry.item_id" :class="entry.status === 'ok' ? 'text-neutral-700 dark:text-neutral-300' : 'text-red-600 dark:text-red-400'">
          {{ entry.name }} — {{ entry.status === 'ok' ? 'done' : entry.error || 'failed' }}
        </li>
      </ul>
    </div>

    <p v-if="uploadError" class="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
      {{ uploadError }}
    </p>

    <div v-if="loading" class="flex justify-center items-center py-12">
      <UIcon name="lucide:loader-2" class="w-8 h-8 animate-spin text-primary" aria-hidden="true" />
    </div>

    <div v-else-if="displayItems.length > 0" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      <StorageItemCard
        v-for="item in displayItems"
        :key="item.item_id"
        :item="item"
        :selectable="isSelecting"
        :selected="selectedIds.has(item.item_id)"
        :pending="pendingById.get(item.item_id) ?? null"
        @open="handleOpen"
        @toggle-select="toggleSelect($event.item_id)"
        @action="handleAction"
        @pending-action="handlePendingAction"
      />
    </div>

    <StorageEmptyState
      v-else-if="items.length > 0"
      icon="lucide:search-x"
      title="No matching items"
      message="No item on this page matches your filter."
    />
    <StorageEmptyState v-else title="This folder is empty" message="Upload a file or create a folder to get started." />

    <div v-if="nextCursor" class="mt-8 flex justify-center">
      <UButton :loading="loadingMore" @click="loadMore">Load more</UButton>
    </div>

    <StorageFileViewer :owner-id="ownerId" :item-id="viewerItemId" @close="viewerItemId = null" @forbidden="handleForbidden" />

    <StorageRenameDialog
      :is-open="renameOpen"
      :current-name="renameTarget?.name ?? ''"
      :title="renameTarget ? 'Rename' : 'New folder'"
      :confirm-label="renameTarget ? 'Save' : 'Create'"
      :placeholder="renameTarget ? 'Name' : 'Folder name'"
      :pending="actionPending"
      :error="actionError"
      @save="submitRename"
      @close="closeRename"
    />

    <StorageMoveDialog
      :is-open="moveOpen"
      :owner-id="ownerId"
      :exclude-id="moveTarget?.item_id"
      :action-error="actionError"
      @select="submitMove"
      @close="closeMove"
    />

    <StorageConfirmDialog
      :is-open="bulkTrashOpen"
      title="Move selected items to trash?"
      :message="`${selectedCount} item(s) will be moved to trash.`"
      confirm-label="Move to trash"
      :pending="actionPending"
      @confirm="submitBulkTrash"
      @close="bulkTrashOpen = false"
    />

    <StorageConfirmDialog
      :is-open="bulkDeleteOpen"
      title="Delete selected items?"
      :message="`${selectedCount} item(s) will be permanently deleted. This cannot be undone.`"
      confirm-label="Delete"
      danger
      :pending="actionPending"
      @confirm="submitBulkDelete"
      @close="bulkDeleteOpen = false"
    />

    <StorageConfirmDialog
      :is-open="deleteTarget !== null"
      title="Delete permanently?"
      :message="deleteMessage"
      confirm-label="Delete"
      danger
      :pending="actionPending"
      :error="actionError"
      @confirm="submitDelete"
      @close="closeDelete"
    />

    <StorageConfirmDialog
      :is-open="notEmptyTarget !== null"
      title="This folder isn't empty"
      message="Delete the items inside it first, then try again."
      confirm-label="OK"
      :show-cancel="false"
      @confirm="notEmptyTarget = null"
      @close="notEmptyTarget = null"
    />

    <StorageConfirmDialog
      :is-open="trashTarget !== null"
      title="Move to trash?"
      :message="trashMessage"
      confirm-label="Move to trash"
      :pending="actionPending"
      :error="actionError"
      @confirm="submitTrash"
      @close="closeTrash"
    />
  </div>
</template>

<script setup lang="ts">
  import type { BulkItemResult, MoveTarget, StorageItemSummary } from '~/app/types/storage'

  type BulkResultRow = BulkItemResult & { name: string }
  import type { UploadEntry } from '~/app/composables/useStorageUploadQueue'

  const props = defineProps<{
    ownerId: string
    folderId?: string
  }>()

  const browse = useStorageBrowse({ ownerId: props.ownerId, folderId: props.folderId })
  const queue = useStorageUploadQueue()

  const {
    items,
    breadcrumb,
    nextCursor,
    loading,
    loadingMore,
    error,
    noAccess,
    filterText,
    filteredItems,
    isSelecting,
    selectedIds,
    selectedCount,
    load,
    loadMore,
    toggleSelect,
    createFolder,
    renameItem,
    moveItem,
    trashItem,
    deleteItem,
    bulkDelete,
    bulkTrash,
    bulkMove,
    clearSelection,
  } = browse

  const viewerItemId = ref<string | null>(null)

  const renameTarget = ref<StorageItemSummary | null>(null)
  const creatingFolder = ref(false)
  const moveTarget = ref<StorageItemSummary | null>(null)
  const bulkMoveOpen = ref(false)
  const bulkTrashOpen = ref(false)
  const bulkDeleteOpen = ref(false)
  const bulkResults = ref<BulkResultRow[]>([])
  const deleteTarget = ref<StorageItemSummary | null>(null)
  const notEmptyTarget = ref<StorageItemSummary | null>(null)
  const trashTarget = ref<StorageItemSummary | null>(null)

  const actionPending = ref(false)
  const actionError = ref<string | null>(null)

  const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
  const uploadError = ref<string | null>(null)

  const pendingById = queue.pendingById

  // A pending tile replaces its now-indexed twin: the queue drops the tile the
  // moment the item is listed, so the indexed item always wins.
  const displayItems = computed<StorageItemSummary[]>(() => {
    const indexedIds = new Set(items.value.map(item => item.item_id))
    const pendingTiles = filterItemsByName(queue.pendingFor(props.folderId), filterText.value)
      .filter(entry => !indexedIds.has(entry.item_id))
      .map(toSummary)
    return [...pendingTiles, ...filteredItems.value]
  })

  function toSummary(entry: UploadEntry): StorageItemSummary {
    return {
      item_id: entry.item_id,
      kind: 'FILE',
      name: entry.name,
      size_bytes: entry.size,
      media_type: 'Unknown',
      content_type: entry.content_type,
      created_date: Date.now(),
      sort_date: Date.now(),
      thumbnail_state: 'PENDING',
    }
  }

  const renameOpen = computed(() => renameTarget.value !== null || creatingFolder.value)
  const moveOpen = computed(() => moveTarget.value !== null || bulkMoveOpen.value)

  /**
   * Capture names *before* the mutation: the refresh that follows drops the
   * affected rows, so looking them up afterwards yields raw ids.
   */
  function captureNames(itemIds: string[]): Map<string, string> {
    const known = new Map(items.value.map(item => [item.item_id, item.name]))
    return new Map(itemIds.map(id => [id, known.get(id) ?? id]))
  }

  function nameResults(results: BulkItemResult[], names: Map<string, string>): BulkResultRow[] {
    return results.map(entry => ({ ...entry, name: names.get(entry.item_id) ?? entry.item_id }))
  }

  const deleteMessage = computed(() =>
    deleteTarget.value ? `"${deleteTarget.value.name}" will be permanently deleted. This cannot be undone.` : '',
  )

  const trashMessage = computed(() => (trashTarget.value ? `"${trashTarget.value.name}" will be moved to trash.` : ''))

  function handleOpen(item: StorageItemSummary) {
    if (item.kind === 'FOLDER') {
      navigateTo(`/storage/${props.ownerId}/${item.item_id}/`)
      return
    }
    viewerItemId.value = item.item_id
  }

  function toggleSelectMode() {
    if (isSelecting.value) {
      clearSelection()
    } else {
      isSelecting.value = true
    }
  }

  /** Only what is on screen — the filter is respected and paging stays lazy. */
  const allVisibleSelected = computed(
    () => filteredItems.value.length > 0 && filteredItems.value.every(item => selectedIds.value.has(item.item_id)),
  )

  function toggleSelectAll() {
    if (allVisibleSelected.value) {
      selectedIds.value = new Set()
      return
    }
    selectedIds.value = new Set(filteredItems.value.map(item => item.item_id))
  }

  function handleForbidden() {
    noAccess.value = true
  }

  function triggerUpload() {
    fileInput.value?.click()
  }

  function handleFileInput(event: Event) {
    const input = event.target as HTMLInputElement
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (files.length) startUpload(files)
  }

  function handleDrop(event: DragEvent) {
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length) startUpload(files)
  }

  async function startUpload(files: File[]) {
    uploadError.value = null

    const result = await queue.enqueue(props.ownerId, props.folderId, files)
    if (!result.success) uploadError.value = result.error
  }

  async function handlePendingAction(action: 'refresh' | 'retry', item: StorageItemSummary) {
    uploadError.value = null

    if (action === 'retry') {
      const result = await queue.retry(item.item_id)
      if (!result.success) uploadError.value = result.error
      return
    }

    await queue.refreshNow()
    await browse.refresh({ silent: true })
  }

  function handleAction(action: 'rename' | 'move' | 'trash' | 'delete', item: StorageItemSummary) {
    actionError.value = null

    if (action === 'rename') renameTarget.value = item
    else if (action === 'move') moveTarget.value = item
    else if (action === 'trash') trashTarget.value = item
    else deleteTarget.value = item
  }

  function openNewFolder() {
    actionError.value = null
    creatingFolder.value = true
  }

  function closeRename() {
    renameTarget.value = null
    creatingFolder.value = false
    actionError.value = null
  }

  async function submitRename(name: string) {
    if (!name) {
      actionError.value = renameTarget.value ? 'Enter a name' : 'Enter a folder name'
      return
    }

    actionPending.value = true
    actionError.value = null

    const result = renameTarget.value
      ? await renameItem(renameTarget.value.item_id, name)
      : await createFolder(name)

    actionPending.value = false

    if (!result.success) {
      actionError.value = result.error
      return
    }

    closeRename()
  }

  function closeMove() {
    moveTarget.value = null
    bulkMoveOpen.value = false
    actionError.value = null
  }

  async function submitMove(target: MoveTarget) {
    actionPending.value = true
    actionError.value = null

    if (bulkMoveOpen.value) {
      const itemIds = [...selectedIds.value]
      const names = captureNames(itemIds)
      const result = await bulkMove(itemIds, target)
      actionPending.value = false

      if (!result.success) {
        actionError.value = result.error
        return
      }

      bulkResults.value = nameResults(result.data.results, names)
      closeMove()
      return
    }

    if (!moveTarget.value) {
      actionPending.value = false
      return
    }

    const result = await moveItem(moveTarget.value.item_id, target)
    actionPending.value = false

    if (!result.success) {
      actionError.value = result.error
      return
    }

    closeMove()
  }

  async function submitBulkTrash() {
    const itemIds = [...selectedIds.value]
    const names = captureNames(itemIds)

    actionPending.value = true
    const result = await bulkTrash(itemIds)
    actionPending.value = false
    bulkTrashOpen.value = false

    if (!result.success) {
      actionError.value = result.error
      return
    }

    // Render the server's per-item verdicts as-is — including a 409 inside a 200.
    bulkResults.value = nameResults(result.data.results, names)
  }

  async function submitBulkDelete() {
    const itemIds = [...selectedIds.value]
    const names = captureNames(itemIds)

    actionPending.value = true
    const result = await bulkDelete(itemIds)
    actionPending.value = false
    bulkDeleteOpen.value = false

    if (!result.success) {
      actionError.value = result.error
      return
    }

    bulkResults.value = nameResults(result.data.results, names)
  }

  function closeDelete() {
    deleteTarget.value = null
    actionError.value = null
  }

  async function submitDelete() {
    if (!deleteTarget.value) return

    actionPending.value = true
    const result = await deleteItem(deleteTarget.value.item_id)
    actionPending.value = false

    if (!result.success) {
      // 409 is a distinct, non-generic outcome: the folder still has children.
      if (result.code === FOLDER_NOT_EMPTY) {
        notEmptyTarget.value = deleteTarget.value
        deleteTarget.value = null
        return
      }
      actionError.value = result.error
      return
    }

    closeDelete()
  }

  function closeTrash() {
    trashTarget.value = null
    actionError.value = null
  }

  async function submitTrash() {
    if (!trashTarget.value) return

    actionPending.value = true
    const result = await trashItem(trashTarget.value.item_id)
    actionPending.value = false

    if (!result.success) {
      // Same 409 as hard delete: the folder still has children.
      if (result.code === FOLDER_NOT_EMPTY) {
        notEmptyTarget.value = trashTarget.value
        trashTarget.value = null
        return
      }
      actionError.value = result.error
      return
    }

    closeTrash()
  }

  onMounted(() => {
    load()
  })

  // The queue drops a tile once its item is listed; reload so the indexed item
  // takes the freed slot instead of the grid losing a card.
  watch(
    () => queue.pendingFor(props.folderId).length,
    (now, before) => {
      if (before !== undefined && now < before) void browse.refresh({ silent: true })
    },
  )
</script>
