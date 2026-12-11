<template>
  <div
    class="relative border border-neutral-200 dark:border-neutral-700 rounded-lg overflow-hidden hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
    :class="selected ? 'ring-2 ring-primary' : ''"
    :data-item-id="item.item_id"
  >
    <button
      type="button"
      class="block w-full text-left"
      :aria-label="item.kind === 'FOLDER' ? `Open folder ${item.name}` : `Open file ${item.name}`"
      @click="$emit('open', item)"
    >
      <div class="aspect-[4/3] w-full overflow-hidden bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center">
        <img
          v-if="showThumbnail"
          :src="imageSource"
          :alt="item.name"
          class="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          @error="thumbnailFailed = true"
        />
        <UIcon v-else :name="iconName" :class="iconColor" class="w-12 h-12" aria-hidden="true" />
      </div>

      <div class="p-3">
        <p class="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">
          {{ item.name }}
        </p>
        <p v-if="item.kind === 'FILE'" class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          {{ formatters.formatFileSize(item.size_bytes) }}
        </p>
        <p class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          {{ formatters.formatDate(new Date(item.created_date)) }}
        </p>
      </div>
    </button>

    <label v-if="selectable" class="absolute top-2 right-2 flex items-center cursor-pointer">
      <input
        type="checkbox"
        class="h-4 w-4 rounded border-neutral-300 text-primary focus:ring-primary"
        :checked="selected"
        :aria-label="`Select ${item.name}`"
        @change="$emit('toggleSelect', item)"
      />
    </label>

    <div v-else class="absolute top-1 right-1">
      <UDropdownMenu :items="menuItems" :content="{ align: 'end' }">
        <UButton
          icon="lucide:ellipsis-vertical"
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-label="`Actions for ${item.name}`"
        />
      </UDropdownMenu>
    </div>

    <div v-if="pending" class="absolute inset-x-0 bottom-0 bg-white/90 dark:bg-neutral-900/90 px-3 py-2">
      <template v-if="pending.status === 'error'">
        <p class="text-xs text-red-600 dark:text-red-400 truncate">{{ pending.error || 'Upload failed' }}</p>
        <button type="button" class="mt-1 text-xs text-primary underline" @click="$emit('pendingAction', 'retry', item)">
          Retry
        </button>
      </template>
      <template v-else-if="pending.status === 'processing'">
        <p class="text-xs text-neutral-600 dark:text-neutral-400">Still processing—refresh</p>
        <button type="button" class="mt-1 text-xs text-primary underline" @click="$emit('pendingAction', 'refresh', item)">
          Refresh
        </button>
      </template>
      <template v-else-if="pending.status === 'uploaded'">
        <p class="text-xs text-neutral-600 dark:text-neutral-400">Added — indexing…</p>
      </template>
      <template v-else>
        <div class="h-1 rounded bg-neutral-200 dark:bg-neutral-700 overflow-hidden">
          <div class="h-full bg-primary transition-all" :style="{ width: `${pending.progress}%` }" />
        </div>
        <p class="mt-1 text-xs text-neutral-600 dark:text-neutral-400">{{ Math.round(pending.progress) }}%</p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
  import type { StorageItemSummary } from '~/app/types/storage'
  import type { UploadStatus } from '~/app/composables/useStorageUploadQueue'

  interface PendingState {
    progress: number
    status: UploadStatus
    error?: string
  }

  const props = defineProps<{
    item: StorageItemSummary
    selectable?: boolean
    selected?: boolean
    pending?: PendingState | null
  }>()

  const emit = defineEmits<{
    open: [item: StorageItemSummary]
    toggleSelect: [item: StorageItemSummary]
    action: [action: 'rename' | 'move' | 'trash' | 'delete', item: StorageItemSummary]
    pendingAction: [action: 'refresh' | 'retry', item: StorageItemSummary]
  }>()

  const menuItems = computed(() => [
    { label: 'Rename', icon: 'lucide:pencil', onSelect: () => emit('action', 'rename', props.item) },
    { label: 'Move to…', icon: 'lucide:folder-input', onSelect: () => emit('action', 'move', props.item) },
    { label: 'Trash', icon: 'lucide:trash', onSelect: () => emit('action', 'trash', props.item) },
    { label: 'Delete permanently', icon: 'lucide:trash-2', onSelect: () => emit('action', 'delete', props.item) },
  ])

  const formatters = useFormatters()

  // An expired signed URL must fall back to the icon, never a broken image.
  const thumbnailFailed = ref(false)
  watch(
    () => props.item.thumbnail_url,
    () => {
      thumbnailFailed.value = false
    },
  )

  /**
   * The derivative when there is one; otherwise the full image for sources that
   * will never get a derivative — `NONE` covers everything ≤512 px on both edges,
   * which the service deliberately skips. `PENDING` keeps the icon and waits.
   */
  const imageSource = computed(() => {
    if (props.item.thumbnail_url) return props.item.thumbnail_url
    if (props.item.thumbnail_state !== 'NONE') return undefined
    if (props.item.kind !== 'FILE' || props.item.media_type !== 'Image') return undefined
    return props.item.file_url
  })

  // A READY item without a URL still renders the icon, never a broken image.
  const showThumbnail = computed(() => !thumbnailFailed.value && !!imageSource.value)

  const iconName = computed(() => {
    if (props.item.kind === 'FOLDER') return 'lucide:folder'
    switch (props.item.media_type) {
      case 'Image':
        return 'lucide:image'
      case 'Video':
        return 'lucide:video'
      case 'Audio':
        return 'lucide:music'
      case 'Document':
        return 'lucide:file-text'
      default:
        return 'lucide:file'
    }
  })

  const iconColor = computed(() => {
    if (props.item.kind === 'FOLDER') return 'text-blue-500'
    switch (props.item.media_type) {
      case 'Image':
        return 'text-green-500'
      case 'Video':
        return 'text-purple-500'
      case 'Audio':
        return 'text-amber-500'
      default:
        return 'text-neutral-500'
    }
  })
</script>
