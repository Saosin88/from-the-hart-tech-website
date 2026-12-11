<template>
  <StorageNoAccess v-if="noAccess" />
  <section v-else-if="ownerId" class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    <StorageSubnav :owner-id="ownerId" active="timeline" />

    <div v-if="error" class="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
      <p class="text-red-800 dark:text-red-200">{{ error }}</p>
    </div>

    <div v-if="loading" class="flex justify-center items-center py-12">
      <UIcon name="lucide:loader-2" class="w-8 h-8 animate-spin text-primary" aria-hidden="true" />
    </div>

    <template v-else-if="groups.length > 0">
      <section v-for="group in groups" :key="group.label" class="mb-8">
        <h2 class="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          {{ group.label }}
        </h2>
        <StorageTimelineGrid :items="group.items" @open="viewerItemId = $event.item_id" />
      </section>

      <div ref="sentinel" class="h-8" aria-hidden="true" />
      <div v-if="loadingMore" class="flex justify-center pb-8">
        <UIcon name="lucide:loader-2" class="w-6 h-6 animate-spin text-primary" aria-hidden="true" />
      </div>
    </template>

    <StorageEmptyState
      v-else
      icon="lucide:images"
      title="No photos or videos yet"
      message="Images and videos you upload will show up here, newest first."
    />

    <StorageFileViewer :owner-id="ownerId" :item-id="viewerItemId" @close="viewerItemId = null" @forbidden="handleForbidden" />
  </section>
</template>

<script setup lang="ts">
  import type { StorageItemSummary } from '~/app/types/storage'

  const route = useRoute()
  const { noAccess, check } = useStorageGuard()
  const api = useStorageAPI()

  const ownerId = ref('')
  const rawItems = ref<StorageItemSummary[]>([])
  const nextCursor = ref<string | null>(null)
  const loading = ref(true)
  const loadingMore = ref(false)
  const error = ref<string | null>(null)
  const viewerItemId = ref<string | null>(null)
  const sentinel = useTemplateRef<HTMLElement>('sentinel')

  let observer: IntersectionObserver | null = null

  const groups = computed(() => groupTimelineByDate(rawItems.value))

  /**
   * A re-indexed item can arrive on a later page with a newer `sort_date`;
   * merge, dedupe, then re-sort so it lands in the right day header (AC-40).
   */
  function merge(incoming: StorageItemSummary[]) {
    const byId = new Map<string, StorageItemSummary>()
    for (const item of [...rawItems.value, ...incoming]) {
      byId.set(item.item_id, item)
    }
    rawItems.value = [...byId.values()].sort((a, b) => b.sort_date - a.sort_date)
  }

  async function load() {
    loading.value = true
    error.value = null

    const result = await api.getTimeline(ownerId.value)
    loading.value = false

    if (!result.success) {
      if (result.forbidden) {
        noAccess.value = true
        return
      }
      error.value = result.error
      return
    }

    rawItems.value = []
    merge(result.data.items ?? [])
    nextCursor.value = result.data.next_cursor ?? null
  }

  async function loadMore() {
    if (!nextCursor.value || loadingMore.value) return

    loadingMore.value = true
    const result = await api.getTimeline(ownerId.value, { cursor: nextCursor.value })
    loadingMore.value = false

    if (!result.success) {
      if (result.forbidden) noAccess.value = true
      else error.value = result.error
      return
    }

    merge(result.data.items ?? [])
    nextCursor.value = result.data.next_cursor ?? null
  }

  function startObserver() {
    if (!sentinel.value || typeof IntersectionObserver === 'undefined') return

    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(entry => entry.isIntersecting)) loadMore()
      },
      { rootMargin: '200px' },
    )
    observer.observe(sentinel.value)
  }

  onMounted(() => {
    const actingId = check(String(route.params.owner))
    if (!actingId) return

    ownerId.value = actingId
    load()
  })

  function handleForbidden() {
    noAccess.value = true
  }

  watch(sentinel, (element) => {
    observer?.disconnect()
    if (element) startObserver()
  })

  onUnmounted(() => {
    observer?.disconnect()
    observer = null
  })
</script>
