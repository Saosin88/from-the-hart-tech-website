import type { StorageItemSummary } from '~/app/types/storage'
import { OWNER_ID, browseBody, imageSummary, json, stubStorage, visitStorage } from './storage-helpers'

const ROOT = `/storage/${OWNER_ID}/`
const UPLOAD_URL = 'https://bucket.fromthehart.test/uploads/key-1?X-Amz-Signature=abc'

function fileRef(fileName: string, mimeType = 'text/plain') {
  // A plain string `contents` is read as a path/alias, so bytes must be a Buffer.
  return { contents: Cypress.Buffer.from('hello upload'), fileName, mimeType }
}

/** `contentType` omitted ⇒ the key is absent from the response (fail-closed path). */
function intent(itemId: string, contentType?: string) {
  return {
    item_id: itemId,
    upload_url: UPLOAD_URL,
    ...(contentType === undefined ? {} : { content_type: contentType }),
    expires_at: Date.now() + 900_000,
  }
}

describe('Storage upload', () => {
  it('sends File.type verbatim and PUTs with the content type the intent response normalized', () => {
    let listed: StorageItemSummary[] = []

    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      'POST /storage/uploads': (req) => {
        req.alias = 'createUploads'
        // Not on the service allowlist → normalized to octet-stream.
        req.reply(json({ uploads: [intent('uploaded-1', 'application/octet-stream')] }))
      },
    })

    let putRequest: { url?: string; headers: Record<string, string | string[]> } | undefined
    cy.intercept('PUT', 'https://bucket.fromthehart.test/**', (req) => {
      putRequest = req
      // The backend "indexes" the ITEM ≤ 5s after the bytes land.
      listed = [
        imageSummary({
          item_id: 'uploaded-1',
          name: 'notes.zzz',
          media_type: 'Unknown',
          content_type: 'application/octet-stream',
          size_bytes: 12,
          thumbnail_state: 'NONE',
          thumbnail_url: undefined,
          file_url: undefined,
          download_url: undefined,
        }),
      ]
      req.reply({ statusCode: 200, body: '' })
    }).as('s3put')

    visitStorage(ROOT)
    cy.contains('This folder is empty').should('exist')

    cy.get('input[type="file"]').selectFile(fileRef('notes.zzz', 'application/x-not-allowlisted'), { force: true })

    // Intent request: no parent_id at the library root, and the browser's own type.
    cy.wait('@createUploads')
      .its('request.body')
      .should('deep.equal', {
        files: [{ name: 'notes.zzz', content_type: 'application/x-not-allowlisted', size: 12 }],
      })

    cy.wait('@s3put')
    cy.then(() => {
      expect(putRequest, 'bytes go to the presigned S3 URL, not the gateway').to.exist
      expect(putRequest?.url).to.contain('bucket.fromthehart.test')
      expect(putRequest?.headers['content-type'], 'PUT uses the normalized type').to.eq('application/octet-stream')
    })

    // Optimistic tile appears before indexing.
    cy.contains('Added — indexing…').should('exist')

    // Once the item shows up in the listing the tile is dropped (no double render).
    cy.contains('Added — indexing…', { timeout: 15000 }).should('not.exist')
    cy.get('[data-item-id="uploaded-1"]').should('have.length', 1)

    cy.then(() => expect(stub.requests[0]).to.eq(`GET /storage/${OWNER_ID}`))
  })

  it('uploads a file whose File.type is empty instead of rejecting it', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      'POST /storage/uploads': (req) => {
        req.alias = 'createUploads'
        req.reply(json({ uploads: [intent('uploaded-1', 'application/octet-stream')] }))
      },
    })

    let putContentType: string | string[] | undefined
    cy.intercept('PUT', 'https://bucket.fromthehart.test/**', (req) => {
      putContentType = req.headers['content-type']
      req.reply({ statusCode: 200, body: '' })
    }).as('s3put')

    visitStorage(ROOT)
    cy.contains('This folder is empty').should('exist')
    cy.get('input[type="file"]').selectFile(fileRef('mystery.zzz', ''), { force: true })

    // Empty string is sent as-is; the service decides what it means.
    cy.wait('@createUploads')
      .its('request.body')
      .should('deep.equal', { files: [{ name: 'mystery.zzz', content_type: '', size: 12 }] })

    cy.wait('@s3put')
    cy.then(() => expect(putContentType).to.eq('application/octet-stream'))
    cy.get('[data-item-id="uploaded-1"]').should('exist')
  })

  it('fails closed, with no PUT, when the intent response has no content_type', () => {
    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      'POST /storage/uploads': req => req.reply(json({ uploads: [intent('uploaded-1')] })),
    })

    let putCount = 0
    cy.intercept('PUT', 'https://bucket.fromthehart.test/**', (req) => {
      putCount += 1
      req.reply({ statusCode: 200, body: '' })
    })

    visitStorage(ROOT)
    cy.get('input[type="file"]').selectFile(fileRef('legacy.txt'), { force: true })

    cy.contains('Upload link invalid — please retry.').should('exist')
    cy.then(() => {
      expect(putCount, 'no PUT without a signed content type').to.eq(0)
      expect(stub.requests.filter(request => request.startsWith(`GET /storage`))).to.have.length(1)
    })
  })

  it('rejects more than 50 files before any request', () => {
    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
    })

    const files = Array.from({ length: 51 }, (_, index) => fileRef(`file-${index}.txt`))

    visitStorage(ROOT)
    cy.contains('This folder is empty').should('exist')
    cy.get('input[type="file"]').selectFile(files, { force: true })

    cy.contains('Upload at most 50 files at a time').should('exist')
    cy.then(() => expect(stub.requests.filter(request => request.startsWith('POST'))).to.have.length(0))
  })

  it('shows a retriable error tile when the PUT fails', () => {
    cy.intercept('PUT', 'https://bucket.fromthehart.test/**', { statusCode: 403, body: '' })

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      'POST /storage/uploads': req => req.reply(json({ uploads: [intent('uploaded-1', 'text/plain')] })),
    })

    visitStorage(ROOT)
    cy.get('input[type="file"]').selectFile(fileRef('retry.txt'), { force: true })

    cy.contains('Upload link expired — please retry.').should('exist')
    cy.contains('button', 'Retry').should('exist')
  })
})

// Faking only Date + the interval keeps the real XHR/fetch stack intact while
// making the 10s cadence and the 2-minute window deterministic. Reconcile
// fetches still need a real turn of the event loop, hence the short waits.
const FAKED_CLOCK_APIS: Cypress.ClockFunction[] = ['Date', 'setInterval', 'clearInterval']

const BROWSE = `GET /storage/${OWNER_ID}`

function browseCalls(stub: { requests: string[] }) {
  return stub.requests.filter(request => request === BROWSE).length
}

describe('Storage upload polling', () => {
  it('drops a tile when its item is listed, without waiting for a thumbnail', () => {
    let listed: StorageItemSummary[] = []

    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      'POST /storage/uploads': req => req.reply(json({ uploads: [intent('uploaded-1', 'text/plain')] })),
    })

    cy.intercept('PUT', 'https://bucket.fromthehart.test/**', (req) => {
      // Indexed, but its thumbnail is still PENDING — the tile must still go.
      listed = [
        imageSummary({
          item_id: 'uploaded-1',
          name: 'indexed.txt',
          media_type: 'Unknown',
          content_type: 'text/plain',
          size_bytes: 12,
          thumbnail_state: 'PENDING',
          thumbnail_url: undefined,
        }),
      ]
      req.reply({ statusCode: 200, body: '' })
    })

    cy.clock(Date.now(), FAKED_CLOCK_APIS)
    visitStorage(ROOT)
    cy.get('input[type="file"]').selectFile(fileRef('indexed.txt'), { force: true })
    cy.contains('Added — indexing…').should('exist')
    cy.wait(500)

    // One interval, one reconcile per tick: nothing before the first 10s tick.
    cy.then(() => expect(browseCalls(stub), 'browses before the first tick').to.eq(1))

    cy.tick(10_000)
    cy.wait(1000)

    cy.contains('Added — indexing…').should('not.exist')
    cy.get('[data-item-id="uploaded-1"] img').should('not.exist')
    cy.get('[data-item-id="uploaded-1"]').should('have.length', 1)
    // Reconcile, then the browser reload that puts the indexed item in the freed slot.
    cy.then(() => expect(browseCalls(stub), 'reconcile + browser reload').to.eq(3))

    // The queue is empty, so the single interval stops.
    let settled = 0
    cy.then(() => {
      settled = browseCalls(stub)
    })
    cy.tick(60_000)
    cy.wait(500)
    cy.then(() => expect(browseCalls(stub), 'no polling once the queue is empty').to.eq(settled))
  })

  it('stops at the 2-minute window and leaves the tile in the re-runnable processing state', () => {
    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      'POST /storage/uploads': req => req.reply(json({ uploads: [intent('uploaded-1', 'text/plain')] })),
    })

    cy.intercept('PUT', 'https://bucket.fromthehart.test/**', { statusCode: 200, body: '' })

    cy.clock(Date.now(), FAKED_CLOCK_APIS)
    visitStorage(ROOT)
    cy.get('input[type="file"]').selectFile(fileRef('slow.txt'), { force: true })
    cy.contains('Added — indexing…').should('exist')
    cy.wait(500)

    // 12 ticks land exactly on the 120s boundary — still inside the window.
    for (let tick = 0; tick < 12; tick++) {
      cy.tick(10_000)
      cy.wait(400)
    }
    cy.contains('Added — indexing…').should('exist')
    cy.then(() => expect(browseCalls(stub), 'a reconcile per tick').to.eq(13))

    // The 13th crosses it: uploaded → processing, polling stops.
    cy.tick(10_000)
    cy.wait(500)
    cy.contains('Still processing—refresh').should('exist')

    let settled = 0
    cy.then(() => {
      settled = browseCalls(stub)
    })
    cy.tick(60_000)
    cy.wait(500)
    cy.then(() => expect(browseCalls(stub), 'no polling after the window').to.eq(settled))
  })

  it('suspends polling off the storage pages and resumes when the queue is back in view', () => {
    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      'POST /storage/uploads': req => req.reply(json({ uploads: [intent('uploaded-1', 'text/plain')] })),
    })

    cy.intercept('PUT', 'https://bucket.fromthehart.test/**', { statusCode: 200, body: '' })

    cy.clock(Date.now(), FAKED_CLOCK_APIS)
    visitStorage(ROOT)
    cy.get('input[type="file"]').selectFile(fileRef('paused.txt'), { force: true })
    cy.contains('Added — indexing…').should('exist')
    cy.wait(500)

    cy.get('header').contains('a', 'Home').click()
    cy.location('pathname').should('eq', '/')
    cy.wait(500)

    // Off a storage page the interval is stopped, even with live work queued.
    let parked = 0
    cy.then(() => {
      parked = browseCalls(stub)
    })
    cy.tick(30_000)
    cy.wait(500)
    cy.then(() => expect(browseCalls(stub), 'no polling off the storage pages').to.eq(parked))

    cy.get('header').contains('a', 'Storage').click()
    cy.location('pathname').should('eq', ROOT)
    cy.wait(500)

    // The queue survived the navigation, and polling picked it back up.
    cy.get('[data-item-id="uploaded-1"]').should('exist')
    let resumed = 0
    cy.then(() => {
      resumed = browseCalls(stub)
    })
    cy.tick(10_000)
    cy.wait(1000)
    cy.then(() => expect(browseCalls(stub), 'polling resumes on return').to.eq(resumed + 1))
  })
})
