import type { Result } from '~/app/types/common'
import type { UploadFileRequest, UploadIntent } from '~/app/types/storage'

export type UploadStatus = 'uploading' | 'uploaded' | 'processing' | 'error'

export interface UploadEntry {
  item_id: string
  owner_id: string
  /** Target folder; absent means the library root. */
  parent_id?: string
  name: string
  /** Normalized by the service — the same value the PUT is signed against. */
  content_type: string
  size: number
  /** 0–100. */
  progress: number
  status: UploadStatus
  error?: string
}

/** Contract limit: 1–50 files per upload-intent request. */
const MAX_UPLOAD_BATCH = 50

const POLL_INTERVAL_MS = 10_000
/** Generous cover for indexing; a slower item falls back to the manual Refresh. */
const POLL_WINDOW_MS = 120_000
/** A hung PUT must not keep the queue "live" forever. */
const UPLOAD_PUT_TIMEOUT_MS = 120_000

const MISSING_CONTENT_TYPE_MESSAGE = 'Upload link invalid — please retry.'

const pendingUploads = ref<UploadEntry[]>([])
/** item_id → File, kept out of the reactive graph: a File must not be proxied. */
const pendingFiles = new Map<string, File>()
const lastUploadedAt = ref<number | null>(null)
/** The current route is a storage page — polling is pointless elsewhere. */
const active = ref(false)

let pollTimer: ReturnType<typeof setInterval> | null = null
let ticking = false
let api: ReturnType<typeof useStorageAPI> | null = null

/** Captured once, inside setup: `useRuntimeConfig()` throws in a timer callback. */
function storageAPI() {
  if (!api) api = useStorageAPI()
  return api
}

function hasLiveWork(): boolean {
  return pendingUploads.value.some(entry => entry.status === 'uploading' || entry.status === 'uploaded')
}

function removeEntry(itemId: string) {
  pendingUploads.value = pendingUploads.value.filter(entry => entry.item_id !== itemId)
  pendingFiles.delete(itemId)
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
}

/** The sole interval starter — one 10s job for every pending upload. */
function ensurePolling() {
  if (!import.meta.client || pollTimer || !active.value || !hasLiveWork()) return
  pollTimer = setInterval(() => void tick(), POLL_INTERVAL_MS)
}

/**
 * Drops entries whose item is now listed in its target folder. The indexed item
 * always wins, whatever its thumbnail state.
 */
async function reconcile() {
  const targets = new Map<string, { ownerId: string; parentId?: string }>()
  for (const entry of pendingUploads.value) {
    targets.set(`${entry.owner_id}|${entry.parent_id ?? ''}`, { ownerId: entry.owner_id, parentId: entry.parent_id })
  }

  for (const target of targets.values()) {
    const result = target.parentId
      ? await storageAPI().browseFolder(target.ownerId, target.parentId)
      : await storageAPI().browseRoot(target.ownerId)
    if (!result.success) continue

    const indexed = new Set((result.data.items ?? []).map(item => item.item_id))
    const stale = pendingUploads.value.filter(
      entry =>
        entry.owner_id === target.ownerId &&
        (entry.parent_id ?? '') === (target.parentId ?? '') &&
        indexed.has(entry.item_id),
    )
    for (const entry of stale) removeEntry(entry.item_id)
  }
}

async function tick() {
  if (ticking) return
  ticking = true

  try {
    if (!active.value || !hasLiveWork()) {
      stopPolling()
      return
    }

    // The window is anchored to the last completed PUT, so a slow batch is not
    // timed out mid-upload.
    if (lastUploadedAt.value !== null && Date.now() - lastUploadedAt.value > POLL_WINDOW_MS) {
      for (const entry of pendingUploads.value) {
        if (entry.status === 'uploaded') entry.status = 'processing'
      }
      stopPolling()
      return
    }

    // Ticks keep running while a PUT is in flight, but there is nothing to look up yet.
    if (!pendingUploads.value.some(entry => entry.status === 'uploaded')) return

    await reconcile()
    if (!hasLiveWork()) stopPolling()
  } finally {
    ticking = false
  }
}

/**
 * Mutate through the array lookup, not the object handed to `putOne`: only the
 * reactive proxy's setters trigger a re-render.
 */
function update(itemId: string, patch: Partial<UploadEntry>) {
  const entry = pendingUploads.value.find(candidate => candidate.item_id === itemId)
  if (entry) Object.assign(entry, patch)
}

function putOne(itemId: string, intent: { upload_url: string; content_type?: string }, file: File) {
  // Fail closed rather than PUT a mismatched type against a presigned URL.
  if (!intent.content_type) {
    update(itemId, { status: 'error', error: MISSING_CONTENT_TYPE_MESSAGE })
    return
  }

  const xhr = new XMLHttpRequest()

  xhr.open('PUT', intent.upload_url)
  xhr.setRequestHeader('Content-Type', intent.content_type)
  xhr.timeout = UPLOAD_PUT_TIMEOUT_MS

  xhr.upload.onprogress = (event) => {
    if (event.lengthComputable) update(itemId, { progress: (event.loaded / event.total) * 100 })
  }

  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300) {
      update(itemId, { progress: 100, status: 'uploaded' })
      lastUploadedAt.value = Date.now()
      ensurePolling()
      return
    }
    update(itemId, {
      status: 'error',
      error: xhr.status === 403 ? 'Upload link expired — please retry.' : `Upload failed (${xhr.status})`,
    })
  }
  xhr.ontimeout = () => update(itemId, { status: 'error', error: 'Upload timed out — please retry.' })
  xhr.onerror = () => update(itemId, { status: 'error', error: 'Upload failed — check your connection.' })
  xhr.onabort = () => update(itemId, { status: 'error', error: 'Upload cancelled.' })

  xhr.send(file)
}

/**
 * Upload state lives at module scope (mirroring useAuthController) so the single
 * polling job survives navigation across the storage pages. Safe here only because
 * every writer is client-guarded and the shipped artifact is a static SPA. A full
 * reload drops it — an already-PUT object still indexes server-side.
 */
export function useStorageUploadQueue() {
  const pendingById = computed(() => new Map(pendingUploads.value.map(entry => [entry.item_id, entry])))

  function pendingFor(folderId?: string): UploadEntry[] {
    return pendingUploads.value.filter(entry => (entry.parent_id ?? '') === (folderId ?? ''))
  }

  /**
   * Validates every file before any request, then creates intents and PUTs
   * straight to S3. `File.type` is sent verbatim — the service normalizes it.
   */
  async function enqueue(ownerId: string, folderId: string | undefined, files: File[]): Promise<Result<UploadEntry[]>> {
    if (files.length === 0) {
      return { success: false, error: 'No files selected' }
    }
    if (files.length > MAX_UPLOAD_BATCH) {
      return { success: false, error: `Upload at most ${MAX_UPLOAD_BATCH} files at a time` }
    }

    const requests: UploadFileRequest[] = []
    const problems: string[] = []

    for (const file of files) {
      const problem = validateUploadName(file.name) ?? validateUploadSize(file.size)

      if (problem) {
        problems.push(`${file.name}: ${problem}`)
        continue
      }

      requests.push({
        ...(folderId ? { parent_id: folderId } : {}),
        name: file.name,
        content_type: file.type,
        size: file.size,
      })
    }

    if (problems.length) {
      return { success: false, error: problems.join('; ') }
    }

    const result = await storageAPI().createUploads(requests)
    if (!result.success) return result

    // Intents come back in input order, matching `files`.
    const queued: { intent: UploadIntent; file: File; entry: UploadEntry }[] = []

    for (const [index, intent] of (result.data.uploads ?? []).entries()) {
      const file = files[index]
      if (!file) continue

      queued.push({
        intent,
        file,
        entry: {
          item_id: intent.item_id,
          owner_id: ownerId,
          ...(folderId ? { parent_id: folderId } : {}),
          name: file.name,
          content_type: intent.content_type ?? '',
          size: file.size,
          progress: 0,
          status: 'uploading',
        },
      })
    }

    // Queue everything first: `putOne` reports through `update()`, which only
    // finds entries that are already in the array.
    pendingUploads.value = [...pendingUploads.value, ...queued.map(item => item.entry)]

    for (const { intent, file, entry } of queued) {
      pendingFiles.set(entry.item_id, file)
      putOne(entry.item_id, intent, file)
    }

    ensurePolling()
    return { success: true, data: queued.map(item => item.entry) }
  }

  async function retry(itemId: string): Promise<Result<UploadEntry[]>> {
    const file = pendingFiles.get(itemId)
    const entry = pendingUploads.value.find(candidate => candidate.item_id === itemId)

    if (!file || !entry) {
      return { success: false, error: 'Upload no longer available — pick the file again.' }
    }

    const { owner_id: ownerId, parent_id: parentId } = entry
    removeEntry(itemId)
    return enqueue(ownerId, parentId, [file])
  }

  /**
   * Manual refresh for a `processing` tile. Not `tick()`: tick returns early
   * while nothing is `uploaded`, which would make the button a no-op.
   */
  async function refreshNow(): Promise<void> {
    if (ticking) return
    ticking = true

    try {
      await reconcile()
      if (!hasLiveWork()) stopPolling()
    } finally {
      ticking = false
    }
  }

  function setActive(onStorageRoute: boolean) {
    // Client-only: module state must never be written during prerendering.
    if (!import.meta.client) return

    active.value = onStorageRoute
    if (onStorageRoute) ensurePolling()
    else stopPolling()
  }

  return { pendingById, pendingFor, enqueue, retry, refreshNow, setActive }
}
