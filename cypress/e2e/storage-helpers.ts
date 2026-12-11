import type { StorageItemSummary } from '~/app/types/storage'

export const OWNER_ID = '550e8400-e29b-41d4-a716-446655440000'
export const OTHER_OWNER_ID = '550e8400-e29b-41d4-a716-446655440001'

const DAY_MS = 86_400_000
/** Fixed instants: noon UTC, two days apart, so group labels stay stable. */
export const TODAY = new Date('2025-06-15T12:00:00.000Z').getTime()
export const TWO_DAYS_AGO = TODAY - 2 * DAY_MS

const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

export function folderSummary(overrides: Partial<StorageItemSummary> = {}): StorageItemSummary {
  return {
    item_id: 'folder-a',
    kind: 'FOLDER',
    name: 'Photos',
    size_bytes: 0,
    media_type: 'Folder',
    created_date: TODAY,
    sort_date: TODAY,
    thumbnail_state: 'NONE',
    ...overrides,
  }
}

export function imageSummary(overrides: Partial<StorageItemSummary> = {}): StorageItemSummary {
  return {
    item_id: 'image-1',
    kind: 'FILE',
    name: 'beach.jpg',
    size_bytes: 2048,
    media_type: 'Image',
    content_type: 'image/jpeg',
    created_date: TODAY,
    sort_date: TODAY,
    thumbnail_state: 'READY',
    // Data URI keeps the flow offline while still exercising <img src=file_url>.
    thumbnail_url: PIXEL,
    file_url: PIXEL,
    download_url: `${PIXEL}#download`,
    ...overrides,
  }
}

export function documentSummary(overrides: Partial<StorageItemSummary> = {}): StorageItemSummary {
  return {
    item_id: 'doc-1',
    kind: 'FILE',
    name: 'notes.pdf',
    size_bytes: 4096,
    media_type: 'Document',
    content_type: 'application/pdf',
    created_date: TODAY,
    sort_date: TODAY,
    thumbnail_state: 'NONE',
    file_url: 'https://cdn.fromthehart.test/notes.pdf?Signature=abc',
    // Paired with file_url: both come from the same signing call.
    download_url: 'https://cdn.fromthehart.test/notes.pdf?Signature=abc&ResponseContentDisposition=attachment',
    ...overrides,
  }
}

export function browseBody(items: StorageItemSummary[], options: { next_cursor?: string | null; breadcrumb?: { item_id: string; name: string }[]; child_count?: number } = {}) {
  return {
    breadcrumb: options.breadcrumb ?? [],
    items,
    next_cursor: options.next_cursor ?? null,
    child_count: options.child_count ?? items.length,
  }
}

export function detailBody(item: StorageItemSummary, overrides: Record<string, unknown> = {}) {
  return {
    ...item,
    owner_id: OWNER_ID,
    parent_id: `ROOT#${OWNER_ID}`,
    trash: false,
    thumbnail_state: item.thumbnail_state ?? (item.thumbnail_url ? 'READY' : 'NONE'),
    ...overrides,
  }
}

export function json(data: unknown) {
  return { statusCode: 200, body: { data } }
}

export function apiError(statusCode: number, code: string, message: string) {
  return { statusCode, body: { error: { code, message, details: null, requestId: 'req-test' } } }
}

function toBase64Url(value: string) {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * A structurally valid but unsigned ID token: `jwt-decode` only decodes, never
 * verifies. Claim names must stay in sync with useAuthController.
 */
export function fakeIdToken(claims: Record<string, unknown> = {}) {
  const payload = {
    exp: Math.floor(Date.now() / 1000) + 3600,
    email_verified: true,
    acting_identity: OWNER_ID,
    entitlements: ['storage'],
    ...claims,
  }

  return `${toBase64Url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${toBase64Url(JSON.stringify(payload))}.sig`
}

export function visitStorage(path: string, claims: Record<string, unknown> = {}) {
  cy.visit(path, {
    onBeforeLoad(win) {
      win.localStorage.setItem('id_token', fakeIdToken(claims))
    },
  })
}

/** Structural slice of Cypress's intercepted request — enough to reply, alias and inspect. */
export interface StorageRequest {
  method: string
  url: string
  /** Parsed request body (JSON bodies arrive already parsed). */
  body?: unknown
  alias?: string
  reply: (response: { statusCode: number; body?: unknown }) => void
  continue: () => void
}

export type StubHandler = (req: StorageRequest, url: URL) => void

export interface StorageStub {
  requests: string[]
}

/**
 * One router for every Storage API call: handlers are keyed by `METHOD /pathname`
 * so each spec states exactly which endpoint it is stubbing. Same-origin
 * `/storage/**` document requests (the SPA routes) are passed through.
 */
export function stubStorage(handlers: Record<string, StubHandler>): StorageStub {
  const appOrigin = new URL(Cypress.config('baseUrl') ?? 'http://localhost:3000').origin
  const state: StorageStub = { requests: [] }

  cy.intercept('**/storage/**', (req) => {
    const url = new URL(req.url)

    if (url.origin === appOrigin) {
      req.continue()
      return
    }

    state.requests.push(`${req.method} ${url.pathname}${url.search}`)

    const handler = handlers[`${req.method} ${url.pathname}`]
    if (!handler) {
      req.reply(apiError(404, 'NOT_FOUND', `Unstubbed: ${req.method} ${url.pathname}`))
      return
    }

    handler(req, url)
  }).as('storageApi')

  return state
}

export function expectStorageCalls(stub: StorageStub, count: number) {
  cy.then(() => expect(stub.requests, 'storage API calls').to.have.length(count))
}

/** Local day label — must match groupTimelineByDate's own key derivation. */
export function dayLabel(epochMs: number) {
  return new Date(epochMs).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}
