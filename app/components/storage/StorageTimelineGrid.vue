<template>
  <div class="timeline-grid flex flex-wrap items-start gap-0.5">
    <button
      v-for="item in items"
      :key="item.item_id"
      type="button"
      :data-item-id="item.item_id"
      :aria-label="`Open ${item.name}`"
      class="relative flex items-center justify-center overflow-hidden bg-neutral-100 transition-opacity hover:opacity-80 dark:bg-neutral-800"
      :style="tileStyle(item)"
      @click="$emit('open', item)"
    >
      <img
        v-if="showImage(item)"
        :src="imageSource(item)"
        :alt="item.name"
        class="h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        @load="measure(item.item_id, $event)"
        @error="markFailed(item.item_id)"
      />
      <UIcon v-else :name="iconName(item)" class="w-6 h-6 text-neutral-400" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
  import type { StorageItemSummary } from '~/app/types/storage'

  defineProps<{ items: StorageItemSummary[] }>()

  defineEmits<{
    open: [item: StorageItemSummary]
  }>()

  /** Expired signed URLs fall back to the icon tile; no refetch is attempted. */
  const failedIds = ref<Set<string>>(new Set())
  /** item_id → width/height, measured on load — the listing carries no dimensions. */
  const ratios = ref<Map<string, number>>(new Map())

  function isImage(item: StorageItemSummary) {
    return item.kind === 'FILE' && item.media_type === 'Image'
  }

  /**
   * Images render from `file_url`: the pipeline skips derivatives for sources
   * ≤512 px, so those would never leave the type-icon placeholder.
   */
  function imageSource(item: StorageItemSummary): string | undefined {
    return isImage(item) ? (item.file_url ?? item.thumbnail_url) : item.thumbnail_url
  }

  function showImage(item: StorageItemSummary) {
    return !!imageSource(item) && !failedIds.value.has(item.item_id)
  }

  /**
   * A justified row (Google Photos): basis is the target row height scaled by the
   * aspect ratio, and growth is proportional to that ratio — so the browser packs
   * as many tiles per row as fit, every tile in a row resolves to one height, and
   * each keeps its own proportions.
   */
  function tileStyle(item: StorageItemSummary) {
    const ratio = ratios.value.get(item.item_id) ?? 1

    return {
      flex: `${ratio} 1 calc(var(--row-height) * ${ratio})`,
      aspectRatio: String(ratio),
    }
  }

  function measure(itemId: string, event: Event) {
    const image = event.target as HTMLImageElement
    if (!image.naturalWidth || !image.naturalHeight) return

    ratios.value = new Map(ratios.value).set(itemId, image.naturalWidth / image.naturalHeight)
  }

  function markFailed(itemId: string) {
    failedIds.value = new Set(failedIds.value).add(itemId)
  }

  function iconName(item: StorageItemSummary): string {
    if (item.kind === 'FOLDER') return 'lucide:folder'
    switch (item.media_type) {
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
  }
</script>

<style scoped>
  .timeline-grid {
    /* Viewport fallback first, then grid-relative: the row height follows the
       container, not the window (the container is capped at max-w-7xl). */
    --row-height: clamp(10rem, 15vw, 15rem);
    --row-height: clamp(10rem, 17cqw, 15rem);
    container-type: inline-size;
  }

  /* Absorbs an under-filled row's slack so the final row keeps the target height
     and stays left-aligned — a lone 4K photo must not stretch across the page. */
  .timeline-grid::after {
    content: '';
    flex: 100000 1 0%;
  }
</style>
