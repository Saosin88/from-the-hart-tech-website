<template>
  <UModal :open="isOpen" title="Move to…" @update:open="!$event && $emit('close')">
    <template #body>
      <nav class="mb-3 flex flex-wrap items-center gap-1 text-sm" aria-label="Destination breadcrumb">
        <!-- `/` is always the library root, never the moving item's current parent. -->
        <button type="button" class="text-primary hover:underline" @click="resetToRoot">/</button>
        <template v-for="(crumb, index) in stack" :key="crumb.item_id">
          <UIcon name="lucide:chevron-right" class="w-4 h-4 text-neutral-400" aria-hidden="true" />
          <button
            v-if="index < stack.length - 1"
            type="button"
            class="text-primary hover:underline"
            @click="drillTo(index)"
          >
            {{ crumb.name }}
          </button>
          <span v-else class="text-neutral-600 dark:text-neutral-400">{{ crumb.name }}</span>
        </template>
      </nav>

      <div v-if="loading" class="flex justify-center py-6">
        <UIcon name="lucide:loader-2" class="w-6 h-6 animate-spin text-primary" aria-hidden="true" />
      </div>

      <p v-else-if="error" class="py-2 text-sm text-red-600 dark:text-red-400">{{ error }}</p>

      <p v-else-if="folders.length === 0" class="py-2 text-sm text-neutral-600 dark:text-neutral-400">
        No folders here.
      </p>

      <ul v-else class="max-h-72 overflow-y-auto">
        <li v-for="folder in folders" :key="folder.item_id">
          <button
            type="button"
            class="flex w-full items-center rounded px-2 py-2 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
            @click="drill(folder)"
          >
            <UIcon name="lucide:folder" class="w-4 h-4 mr-2 text-blue-500" aria-hidden="true" />
            <span class="truncate">{{ folder.name }}</span>
            <UIcon name="lucide:chevron-right" class="w-4 h-4 ml-auto text-neutral-400" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </template>
    <template #footer>
      <p v-if="actionError" class="mr-auto self-center text-sm text-red-600 dark:text-red-400">{{ actionError }}</p>
      <UButton color="neutral" variant="ghost" @click="$emit('close')">Cancel</UButton>
      <!-- Root is a valid destination: it moves via `move_to_root`, not `parent_id`. -->
      <UButton @click="choose">Move here</UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import type { BreadcrumbEntry, MoveTarget, StorageItemSummary } from '~/app/types/storage'

  const props = defineProps<{
    isOpen: boolean
    ownerId: string
    /** The item being moved — it can never be its own destination. */
    excludeId?: string
    /** Move failure (e.g. self/descendant) surfaced from the caller. */
    actionError?: string | null
  }>()

  const emit = defineEmits<{
    select: [target: MoveTarget]
    close: []
  }>()

  const api = useStorageAPI()

  const stack = ref<BreadcrumbEntry[]>([])
  const folders = ref<StorageItemSummary[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  const destinationId = computed(() => stack.value[stack.value.length - 1]?.item_id ?? null)

  /** Root moves as `move_to_root`; a folder as `parent_id`. The union cannot combine them. */
  const destination = computed<MoveTarget>(() =>
    destinationId.value ? { parent_id: destinationId.value } : { move_to_root: true },
  )

  async function load() {
    loading.value = true
    error.value = null

    const result = destinationId.value
      ? await api.browseFolder(props.ownerId, destinationId.value)
      : await api.browseRoot(props.ownerId)

    loading.value = false

    if (!result.success) {
      error.value = result.forbidden ? STORAGE_NO_ACCESS_MESSAGE : result.error
      folders.value = []
      return
    }

    folders.value = (result.data.items ?? []).filter(
      item => item.kind === 'FOLDER' && item.item_id !== props.excludeId,
    )
  }

  function drill(folder: StorageItemSummary) {
    stack.value = [...stack.value, { item_id: folder.item_id, name: folder.name }]
    load()
  }

  function drillTo(index: number) {
    stack.value = stack.value.slice(0, index + 1)
    load()
  }

  function resetToRoot() {
    stack.value = []
    load()
  }

  function choose() {
    emit('select', destination.value)
  }

  watch(
    () => props.isOpen,
    (isOpen) => {
      if (!isOpen) return
      stack.value = []
      load()
    },
  )
</script>
