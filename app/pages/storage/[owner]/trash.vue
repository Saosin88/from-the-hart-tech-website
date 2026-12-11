<template>
  <StorageNoAccess v-if="noAccess" />
  <section v-else-if="ownerId" class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    <StorageSubnav :owner-id="ownerId" active="trash" />

    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm text-neutral-600 dark:text-neutral-400">
        Items are permanently deleted 30 days after trashing.
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <UButton
          :icon="isSelecting ? 'lucide:x' : 'lucide:check-square'"
          :color="isSelecting ? 'primary' : 'neutral'"
          variant="outline"
          :aria-pressed="isSelecting"
          :disabled="trashIsEmpty"
          @click="toggleSelectMode"
        >
          {{ isSelecting ? 'Done' : 'Select' }}
        </UButton>
        <UButton
          color="neutral"
          variant="outline"
          icon="lucide:archive-restore"
          :disabled="trashIsEmpty"
          :loading="operationPending && operationVerb === 'Restored'"
          @click="restoreAll"
        >
          Restore all
        </UButton>
        <UButton
          color="error"
          variant="outline"
          icon="lucide:trash-2"
          :disabled="trashIsEmpty"
          @click="emptyTrashOpen = true"
        >
          Empty trash
        </UButton>
      </div>
    </div>

    <div
      v-if="isSelecting"
      class="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-800"
    >
      <span class="text-sm text-neutral-700 dark:text-neutral-300">{{ selectedCount }} selected</span>
      <UButton
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Select all trashed items"
        :disabled="items.length === 0"
        @click="toggleSelectAll"
      >
        {{ allSelected ? 'Clear' : 'Select all' }}
      </UButton>
      <UButton
        size="sm"
        color="neutral"
        variant="outline"
        aria-label="Restore selected"
        :disabled="selectedCount === 0"
        :loading="actionPending"
        @click="bulkRestore"
      >
        Restore
      </UButton>
      <UButton size="sm" color="neutral" variant="ghost" class="ml-auto" @click="clearSelection">Cancel</UButton>
    </div>

    <div v-if="bulkResults.length" class="mb-4 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700" role="status">
      <div class="mb-2 flex items-center justify-between">
        <p class="text-sm font-medium text-neutral-900 dark:text-neutral-100">Restore results</p>
        <UButton size="xs" color="neutral" variant="ghost" @click="bulkResults = []">Dismiss</UButton>
      </div>
      <ul class="space-y-1 text-sm">
        <li
          v-for="entry in bulkResults"
          :key="entry.item_id"
          :class="entry.status === 'ok' ? 'text-neutral-700 dark:text-neutral-300' : 'text-red-600 dark:text-red-400'"
        >
          {{ entry.name }} — {{ entry.status === 'ok' ? 'done' : entry.error || 'failed' }}
        </li>
      </ul>
    </div>

    <div
      v-if="trashOperation"
      class="mb-4 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700"
      role="status"
    >
      <div class="mb-2 flex items-center justify-between">
        <p class="text-sm font-medium text-neutral-900 dark:text-neutral-100">
          {{ trashOperation.verb }} {{ trashOperation.count }} item{{ trashOperation.count === 1 ? '' : 's' }}.
        </p>
        <UButton size="xs" color="neutral" variant="ghost" @click="trashOperation = null">Dismiss</UButton>
      </div>
      <p v-if="trashOperation.capped" class="text-sm text-amber-600 dark:text-amber-400">
        Some items could not be {{ trashOperation.verb.toLowerCase() }} — try again.
      </p>
      <ul v-if="trashOperation.failed.length" class="mt-2 space-y-1 text-sm">
        <li v-for="failure in trashOperation.failed" :key="failure.item_id" class="text-red-600 dark:text-red-400">
          {{ failure.item_id }} — {{ failure.error }}
        </li>
      </ul>
    </div>

    <div v-if="error" class="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
      <p class="text-red-800 dark:text-red-200">{{ error }}</p>
    </div>

    <div v-if="loading" class="flex justify-center items-center py-12">
      <UIcon name="lucide:loader-2" class="w-8 h-8 animate-spin text-primary" aria-hidden="true" />
    </div>

    <ul v-else-if="items.length > 0" class="divide-y divide-neutral-200 dark:divide-neutral-700 border border-neutral-200 dark:border-neutral-700 rounded-lg">
      <li v-for="item in items" :key="item.item_id" :data-item-id="item.item_id" class="flex items-center gap-3 p-3">
        <input
          v-if="isSelecting"
          type="checkbox"
          class="h-4 w-4 shrink-0 rounded border-neutral-300 text-primary focus:ring-primary"
          :checked="selectedIds.has(item.item_id)"
          :aria-label="`Select ${item.name}`"
          @change="toggleSelect(item.item_id)"
        />
        <UIcon :name="iconName(item)" class="w-5 h-5 shrink-0" :class="iconColor(item)" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm text-neutral-900 dark:text-neutral-100">{{ item.name }}</p>
          <p class="text-xs text-neutral-500 dark:text-neutral-400">
            {{ formatters.formatDate(new Date(item.created_date)) }}
            <span v-if="item.kind === 'FILE'"> · {{ formatters.formatFileSize(item.size_bytes) }}</span>
          </p>
        </div>
        <template v-if="!isSelecting">
          <UButton size="xs" color="neutral" variant="outline" @click="restore(item)">Restore</UButton>
          <UButton size="xs" color="error" variant="outline" @click="confirmTarget = item">Delete</UButton>
        </template>
      </li>
    </ul>

    <StorageEmptyState v-else icon="lucide:trash-2" title="Trash is empty" message="Items you trash will appear here." />

    <div v-if="nextCursor" class="mt-8 flex justify-center">
      <UButton :loading="loadingMore" @click="loadMore">Load more</UButton>
    </div>

    <StorageConfirmDialog
      :is-open="confirmTarget !== null"
      title="Delete permanently?"
      :message="confirmMessage"
      confirm-label="Delete"
      danger
      :pending="actionPending"
      @confirm="permanentDelete"
      @close="confirmTarget = null"
    />

    <StorageConfirmDialog
      :is-open="emptyTrashOpen"
      title="Empty trash?"
      message="Permanently delete all items in trash? This cannot be undone."
      :details="operationDetails"
      confirm-label="Delete all"
      danger
      :pending="operationPending"
      @confirm="emptyTrash"
      @close="emptyTrashOpen = false"
    />
  </section>
</template>

<script setup lang="ts">
  import type { Result } from '~/app/types/common'
  import type { BulkItemResult, PurgeFailure, StorageItemSummary } from '~/app/types/storage'

  type BulkResultRow = BulkItemResult & { name: string }

  const route = useRoute()
  const { noAccess, check } = useStorageGuard()
  const api = useStorageAPI()
  const formatters = useFormatters()

  const ownerId = ref('')
  const items = ref<StorageItemSummary[]>([])
  const nextCursor = ref<string | null>(null)
  const loading = ref(true)
  const loadingMore = ref(false)
  const error = ref<string | null>(null)
  const confirmTarget = ref<StorageItemSummary | null>(null)
  const actionPending = ref(false)

  const isSelecting = ref(false)
  const selectedIds = ref<Set<string>>(new Set())
  const selectedCount = computed(() => selectedIds.value.size)
  const bulkResults = ref<BulkResultRow[]>([])

  const emptyTrashOpen = ref(false)

  /** Trash-wide operations (purge / restore-all) share this one shape. */
  interface TrashWideStep {
    count: number
    failed: PurgeFailure[]
    truncated: boolean
  }

  interface TrashWideOutcome {
    verb: 'Deleted' | 'Restored'
    count: number
    failed: PurgeFailure[]
    capped: boolean
  }

  const operationPending = ref(false)
  const operationCount = ref(0)
  const operationVerb = ref<'Deleted' | 'Restored'>('Deleted')
  const trashOperation = ref<TrashWideOutcome | null>(null)

  // Each call is bounded by the service; a huge trash needs repeated rounds.
  const MAX_TRASH_OPERATION_CALLS = 100

  const trashIsEmpty = computed(() => items.value.length === 0 && nextCursor.value === null)
  const operationDetails = computed(() =>
    operationPending.value ? [`${operationVerb.value} ${operationCount.value} items…`] : [],
  )

  const confirmMessage = computed(() =>
    confirmTarget.value ? `"${confirmTarget.value.name}" will be permanently deleted. This cannot be undone.` : '',
  )

  function iconName(item: StorageItemSummary) {
    if (item.kind === 'FOLDER') return 'lucide:folder'
    return item.media_type === 'Image' ? 'lucide:image' : 'lucide:file'
  }

  function iconColor(item: StorageItemSummary) {
    if (item.kind === 'FOLDER') return 'text-blue-500'
    return item.media_type === 'Image' ? 'text-green-500' : 'text-neutral-500'
  }

  function applyError(message: string, isForbidden: boolean) {
    if (isForbidden) {
      noAccess.value = true
      return
    }
    error.value = message
  }

  async function load() {
    loading.value = true
    error.value = null

    const result = await api.getTrash(ownerId.value)
    loading.value = false

    if (!result.success) {
      applyError(result.error, !!result.forbidden)
      return
    }

    items.value = result.data.items ?? []
    nextCursor.value = result.data.next_cursor ?? null
  }

  async function loadMore() {
    if (!nextCursor.value) return

    loadingMore.value = true
    const result = await api.getTrash(ownerId.value, { cursor: nextCursor.value })
    loadingMore.value = false

    if (!result.success) {
      applyError(result.error, !!result.forbidden)
      return
    }

    items.value = [...items.value, ...(result.data.items ?? [])]
    nextCursor.value = result.data.next_cursor ?? null
  }

  function toggleSelectMode() {
    if (!isSelecting.value) {
      isSelecting.value = true
      return
    }
    clearSelection()
  }

  const allSelected = computed(
    () => items.value.length > 0 && items.value.every(item => selectedIds.value.has(item.item_id)),
  )

  function toggleSelectAll() {
    selectedIds.value = allSelected.value ? new Set() : new Set(items.value.map(item => item.item_id))
  }

  function toggleSelect(itemId: string) {
    const next = new Set(selectedIds.value)
    if (next.has(itemId)) next.delete(itemId)
    else next.add(itemId)
    selectedIds.value = next
  }

  function clearSelection() {
    selectedIds.value = new Set()
    isSelecting.value = false
  }

  /** One batch restore; the service decides per item (idempotent, ignore-if-live). */
  async function bulkRestore() {
    const itemIds = [...selectedIds.value]
    if (!itemIds.length) return

    // Names must be captured before the reload drops the restored rows.
    const known = new Map(items.value.map(item => [item.item_id, item.name]))
    const names = new Map(itemIds.map(id => [id, known.get(id) ?? id]))

    actionPending.value = true

    // The service caps each request, so a select-all selection is batched.
    const results: BulkItemResult[] = []
    let failure: { message: string; forbidden: boolean } | null = null

    for (const items of chunkForBulk(itemIds)) {
      const result = await api.bulk({ action: 'restore', items })
      if (!result.success) {
        failure = { message: result.error, forbidden: !!result.forbidden }
        break
      }
      results.push(...result.data.results)
    }

    actionPending.value = false

    bulkResults.value = results.map(entry => ({
      ...entry,
      name: names.get(entry.item_id) ?? entry.item_id,
    }))
    clearSelection()
    await load()
    if (failure) applyError(failure.message, failure.forbidden)
  }

  async function restore(item: StorageItemSummary) {
    error.value = null
    const result = await api.restoreItem(ownerId.value, item.item_id)

    if (!result.success) {
      applyError(result.error, !!result.forbidden)
      return
    }

    items.value = items.value.filter(entry => entry.item_id !== item.item_id)
  }

  async function permanentDelete() {
    if (!confirmTarget.value) return

    actionPending.value = true
    const result = await api.deleteItem(ownerId.value, confirmTarget.value.item_id)
    actionPending.value = false

    if (!result.success) {
      applyError(result.error, !!result.forbidden)
      return
    }

    items.value = items.value.filter(entry => entry.item_id !== confirmTarget.value?.item_id)
    confirmTarget.value = null
  }

  /**
   * Loops while the service reports `truncated`, then always surfaces what
   * happened. The service owns page bounding, idempotency and per-item failures.
   */
  async function runTrashWideOperation(
    verb: 'Deleted' | 'Restored',
    step: () => Promise<Result<TrashWideStep>>,
  ) {
    operationPending.value = true
    operationVerb.value = verb
    operationCount.value = 0
    trashOperation.value = null

    let count = 0
    let capped = false
    let abort: { message: string; forbidden: boolean } | null = null
    const failed: PurgeFailure[] = []

    for (let call = 0; call < MAX_TRASH_OPERATION_CALLS; call++) {
      const result = await step()

      if (!result.success) {
        // Partial counts are still reported; the error surfaces after the reload.
        abort = { message: result.error, forbidden: !!result.forbidden }
        break
      }

      count += result.data.count
      failed.push(...result.data.failed)
      operationCount.value = count

      if (!result.data.truncated) break
      if (call === MAX_TRASH_OPERATION_CALLS - 1) capped = true
    }

    operationPending.value = false
    trashOperation.value = { verb, count, failed, capped }
    await load()
    if (abort) applyError(abort.message, abort.forbidden)
  }

  async function emptyTrash() {
    await runTrashWideOperation('Deleted', async () => {
      const result = await api.purgeTrash(ownerId.value)
      if (!result.success) return result
      return {
        success: true,
        data: { count: result.data.deleted, failed: result.data.failed ?? [], truncated: result.data.truncated },
      }
    })
    emptyTrashOpen.value = false
  }

  async function restoreAll() {
    await runTrashWideOperation('Restored', async () => {
      const result = await api.restoreTrash(ownerId.value)
      if (!result.success) return result
      return {
        success: true,
        data: { count: result.data.restored, failed: result.data.failed ?? [], truncated: result.data.truncated },
      }
    })
  }

  onMounted(() => {
    const actingId = check(String(route.params.owner))
    if (!actingId) return

    ownerId.value = actingId
    load()
  })
</script>
