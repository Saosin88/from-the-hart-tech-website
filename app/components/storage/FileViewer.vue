<template>
  <div v-if="itemId" class="fixed inset-0 z-50 bg-black/95 backdrop-blur-sm" role="dialog" aria-modal="true" :aria-label="detail?.name || 'File viewer'">
    <div class="absolute inset-0 flex flex-col">
      <div class="absolute top-0 left-0 right-0 bg-gradient-to-b from-black/60 to-transparent z-10">
        <div class="flex items-center justify-between p-4">
          <div class="flex items-center space-x-3 flex-1 min-w-0">
            <UButton icon="lucide:x" color="neutral" variant="ghost" size="lg" aria-label="Close viewer" @click="$emit('close')" />
            <h2 class="text-lg font-medium text-white truncate">
              {{ detail?.name || 'Loading…' }}
            </h2>
          </div>

          <div class="flex items-center space-x-2">
            <UButton
              v-if="detail?.download_url"
              icon="lucide:download"
              color="neutral"
              variant="ghost"
              size="lg"
              aria-label="Download file"
              @click="download"
            />
            <UButton
              icon="lucide:info"
              color="neutral"
              variant="ghost"
              size="lg"
              :aria-label="showInfo ? 'Hide info' : 'Show info'"
              @click="showInfo = !showInfo"
            />
          </div>
        </div>
      </div>

      <div class="flex-1 flex items-center justify-center p-20">
        <div v-if="loading" class="text-center">
          <UIcon name="lucide:loader-2" class="w-12 h-12 animate-spin text-white mx-auto mb-4" aria-hidden="true" />
          <p class="text-white text-lg">Loading file…</p>
        </div>

        <div v-else-if="error" class="text-center max-w-md">
          <UIcon name="lucide:alert-circle" class="w-16 h-16 text-red-400 mx-auto mb-4" aria-hidden="true" />
          <p class="text-white text-lg mb-4">{{ error }}</p>
          <UButton color="neutral" @click="$emit('close')">Close</UButton>
        </div>

        <div v-else-if="detail">
          <div v-if="isImage && !expired" class="relative">
            <div v-if="imageLoading" class="flex items-center justify-center" style="min-width: 200px; min-height: 200px">
              <UIcon name="lucide:loader-2" class="w-12 h-12 animate-spin text-white" aria-hidden="true" />
            </div>
            <img
              :src="detail.file_url"
              :alt="detail.name"
              class="max-h-[80vh] object-contain rounded-lg shadow-2xl"
              :class="imageLoading ? 'opacity-0 absolute' : 'opacity-100'"
              @load="imageLoading = false"
              @error="handleImageError"
            />
          </div>

          <div v-else class="text-center">
            <UIcon :name="fallbackIcon" class="w-24 h-24 text-neutral-400 mx-auto mb-6" aria-hidden="true" />
            <h3 class="text-white text-xl font-medium mb-2">{{ detail.name }}</h3>
            <p class="text-neutral-300 mb-6">{{ formatters.formatFileSize(detail.size_bytes) }}</p>
            <p v-if="expired" class="text-amber-300 mb-6">This link has expired — refresh the page.</p>
            <a
              v-if="detail.download_url && !expired"
              :href="detail.download_url"
              class="inline-flex items-center rounded-md bg-primary px-4 py-2 text-white"
            >
              <UIcon name="lucide:download" class="w-5 h-5 mr-2" aria-hidden="true" />
              Download File
            </a>
          </div>
        </div>
      </div>
    </div>

    <div v-if="showInfo && detail" class="absolute top-0 right-0 bottom-0 w-80 bg-neutral-900/95 backdrop-blur-md border-l border-neutral-700 overflow-y-auto">
      <div class="p-6">
        <h3 class="text-lg font-semibold text-white mb-6">File Information</h3>

        <dl class="space-y-4">
          <div>
            <dt class="text-sm text-neutral-400 mb-1">Name</dt>
            <dd class="text-sm text-white break-all">{{ detail.name }}</dd>
          </div>
          <div>
            <dt class="text-sm text-neutral-400 mb-1">Size</dt>
            <dd class="text-sm text-white">{{ formatters.formatFileSize(detail.size_bytes) }}</dd>
          </div>
          <div>
            <dt class="text-sm text-neutral-400 mb-1">Type</dt>
            <dd class="text-sm text-white">{{ detail.content_type || detail.media_type }}</dd>
          </div>
          <div>
            <dt class="text-sm text-neutral-400 mb-1">Created</dt>
            <dd class="text-sm text-white">{{ formatters.formatDate(new Date(detail.created_date)) }}</dd>
          </div>

          <template v-if="metadata?.type === 'image'">
            <div>
              <dt class="text-sm text-neutral-400 mb-1">Dimensions</dt>
              <dd class="text-sm text-white">{{ metadata.width }} × {{ metadata.height }}</dd>
            </div>
            <div v-if="metadata.gps">
              <dt class="text-sm text-neutral-400 mb-1">Location</dt>
              <dd class="text-sm text-white">
                {{ metadata.gps.latitude.toFixed(5) }}, {{ metadata.gps.longitude.toFixed(5) }}
                <span v-if="metadata.gps.altitude"> · {{ Math.round(metadata.gps.altitude) }} m</span>
              </dd>
            </div>
            <div v-if="exifEntries.length">
              <dt class="text-sm text-neutral-400 mb-1">EXIF</dt>
              <dd class="text-sm text-white space-y-1">
                <p v-for="entry in exifEntries" :key="entry.key" class="break-all">
                  <span class="text-neutral-400">{{ entry.key }}:</span> {{ entry.value }}
                </p>
              </dd>
            </div>
          </template>

          <template v-else-if="metadata?.type === 'audio'">
            <div v-if="metadata.title">
              <dt class="text-sm text-neutral-400 mb-1">Title</dt>
              <dd class="text-sm text-white">{{ metadata.title }}</dd>
            </div>
            <div v-if="metadata.artist">
              <dt class="text-sm text-neutral-400 mb-1">Artist</dt>
              <dd class="text-sm text-white">{{ metadata.artist }}</dd>
            </div>
            <div v-if="metadata.album">
              <dt class="text-sm text-neutral-400 mb-1">Album</dt>
              <dd class="text-sm text-white">{{ metadata.album }}</dd>
            </div>
            <div>
              <dt class="text-sm text-neutral-400 mb-1">Duration</dt>
              <dd class="text-sm text-white">{{ formatters.formatDuration(metadata.duration_ms / 1000) }}</dd>
            </div>
            <div>
              <dt class="text-sm text-neutral-400 mb-1">Bitrate</dt>
              <dd class="text-sm text-white">{{ Math.round(metadata.bitrate / 1000) }} kbps</dd>
            </div>
            <div>
              <dt class="text-sm text-neutral-400 mb-1">Sample rate</dt>
              <dd class="text-sm text-white">{{ metadata.sample_rate }} Hz</dd>
            </div>
          </template>

          <template v-else-if="metadata?.type === 'document'">
            <div v-if="metadata.title">
              <dt class="text-sm text-neutral-400 mb-1">Title</dt>
              <dd class="text-sm text-white">{{ metadata.title }}</dd>
            </div>
            <div v-if="metadata.author">
              <dt class="text-sm text-neutral-400 mb-1">Author</dt>
              <dd class="text-sm text-white">{{ metadata.author }}</dd>
            </div>
            <div>
              <dt class="text-sm text-neutral-400 mb-1">Pages</dt>
              <dd class="text-sm text-white">{{ metadata.page_count }}</dd>
            </div>
          </template>
        </dl>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import type { MediaMetadata, StorageItemDetail } from '~/app/types/storage'

  const props = defineProps<{
    ownerId: string
    itemId: string | null
  }>()

  const emit = defineEmits<{
    close: []
    folderDetected: [itemId: string]
    forbidden: []
  }>()

  const api = useStorageAPI()
  const formatters = useFormatters()

  const detail = ref<StorageItemDetail | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const showInfo = ref(false)
  const imageLoading = ref(true)
  const expired = ref(false)

  // Signed URLs expire; a failed image gets exactly one detail refetch (AC-38).
  let imageRetried = false

  const metadata = computed<MediaMetadata | undefined>(() => detail.value?.media_metadata)
  const isImage = computed(() => detail.value?.kind === 'FILE' && detail.value?.media_type === 'Image')

  const fallbackIcon = computed(() => {
    switch (detail.value?.media_type) {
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

  const exifEntries = computed(() => {
    const exif = metadata.value?.type === 'image' ? metadata.value.exif : undefined
    if (!exif) return []
    return Object.entries(exif)
      .filter(([, value]) => value !== null && value !== undefined && typeof value !== 'object')
      .slice(0, 12)
      .map(([key, value]) => ({ key, value: String(value) }))
  })

  async function load(): Promise<boolean> {
    if (!props.itemId) return false

    loading.value = true
    error.value = null
    imageLoading.value = true
    expired.value = false

    const result = await api.getItem(props.ownerId, props.itemId)
    loading.value = false

    if (!result.success) {
      if (result.forbidden) {
        // Entitlement lost mid-session: the page owns the no-access state, not
        // this overlay.
        emit('forbidden')
        error.value = STORAGE_NO_ACCESS_MESSAGE
      } else {
        error.value = result.error
      }
      return false
    }

    if (result.data.kind === 'FOLDER') {
      emit('folderDetected', result.data.item_id)
      return false
    }

    detail.value = result.data
    return true
  }

  async function handleImageError() {
    imageLoading.value = false
    if (imageRetried) {
      expired.value = true
      return
    }

    imageRetried = true
    const previousUrl = detail.value?.file_url
    await load()

    // Same URL means the signature did not change — nothing left to try.
    if (detail.value?.file_url === previousUrl) {
      expired.value = true
      imageLoading.value = false
    }
  }

  function download() {
    // The service derives the link (and its Content-Disposition); use it verbatim.
    const url = detail.value?.download_url
    if (!url) return

    const link = document.createElement('a')
    link.href = url
    link.target = '_blank'
    // Firefox only honours a click on an attached anchor; remove it immediately.
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  watch(
    () => props.itemId,
    async (itemId) => {
      imageRetried = false
      showInfo.value = false

      if (!itemId) {
        detail.value = null
        error.value = null
        return
      }

      await load()
    },
    { immediate: true },
  )
</script>
