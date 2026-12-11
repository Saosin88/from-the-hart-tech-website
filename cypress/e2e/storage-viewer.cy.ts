import {
  OWNER_ID,
  browseBody,
  detailBody,
  documentSummary,
  folderSummary,
  imageSummary,
  apiError,
  json,
  stubStorage,
  visitStorage,
} from './storage-helpers'

const ROOT = `/storage/${OWNER_ID}/`

describe('Storage file viewer', () => {
  it('fetches the detail endpoint on click and renders the image with its metadata', () => {
    const image = imageSummary()
    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([image]))),
      [`GET /storage/${OWNER_ID}/${image.item_id}`]: req =>
        req.reply(
          json(
            detailBody(image, {
              media_metadata: {
                type: 'image',
                width: 4032,
                height: 3024,
                exif: { Make: 'Canon', Model: 'EOS R6' },
                gps: { latitude: 51.5, longitude: -0.12, altitude: 35 },
              },
            }),
          ),
        ),
    })

    visitStorage(ROOT)
    cy.contains('beach.jpg').click()

    cy.get(`img[src="${image.file_url}"]`).should('exist')
    cy.get('button[aria-label="Show info"]').click()

    cy.contains('4032 × 3024').should('exist')
    cy.contains('Canon').should('exist')
    cy.contains('51.50000').should('exist')

    // The detail endpoint, not the list-level URL, is what the viewer reads.
    cy.then(() => expect(stub.requests).to.include(`GET /storage/${OWNER_ID}/image-1`))
  })

  it('renders audio metadata fields', () => {
    const audio = imageSummary({ item_id: 'audio-1', name: 'song.mp3', media_type: 'Audio', content_type: 'audio/mpeg' })

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([audio]))),
      [`GET /storage/${OWNER_ID}/audio-1`]: req =>
        req.reply(
          json(
            detailBody(audio, {
              media_metadata: {
                type: 'audio',
                duration_ms: 245_000,
                bitrate: 320_000,
                sample_rate: 44100,
                artist: 'The Band',
                title: 'A Song',
                album: 'Greatest Hits',
              },
            }),
          ),
        ),
    })

    visitStorage(ROOT)
    cy.contains('song.mp3').click()
    cy.get('button[aria-label="Show info"]').click()

    cy.contains('The Band').should('exist')
    cy.contains('A Song').should('exist')
    cy.contains('Greatest Hits').should('exist')
    cy.contains('4m 5s').should('exist')
    cy.contains('320 kbps').should('exist')
    cy.contains('44100 Hz').should('exist')
  })

  it('renders a download card and document metadata for non-image media', () => {
    const doc = documentSummary()

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([doc]))),
      [`GET /storage/${OWNER_ID}/doc-1`]: req =>
        req.reply(
          json(
            detailBody(doc, {
              media_metadata: { type: 'document', page_count: 12, author: 'Ada', title: 'Notes' },
            }),
          ),
        ),
    })

    visitStorage(ROOT)
    cy.contains('notes.pdf').click()

    // The service-derived link is used verbatim — never rebuilt from file_url.
    cy.get(`a[href="${doc.download_url}"]`).should('exist').and('not.have.attr', 'download')
    cy.get(`a[href="${doc.file_url}"]`).should('not.exist')
    cy.get('button[aria-label="Download file"]').should('exist')

    cy.get('button[aria-label="Show info"]').click()
    cy.contains('Ada').should('exist')
    cy.contains('12').should('exist')
  })

  it('re-fetches the detail once on an expired signed URL, then reports expiry', () => {
    const expired = imageSummary({ file_url: 'https://cdn-expired.test/beach.jpg?Signature=stale' })
    let detailCalls = 0

    cy.intercept('https://cdn-expired.test/**', { statusCode: 403, body: '' })

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([expired]))),
      [`GET /storage/${OWNER_ID}/image-1`]: req => {
        detailCalls += 1
        req.reply(json(detailBody(expired)))
      },
    })

    visitStorage(ROOT)
    cy.contains('beach.jpg').click()

    cy.contains('This link has expired — refresh the page.').should('exist')
    cy.then(() => expect(detailCalls, 'detail fetches').to.eq(2))
  })

  it('redirects a folder deep-link to its trailing-slash route', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      [`GET /storage/${OWNER_ID}/folder-a`]: req =>
        req.reply(json(detailBody(folderSummary()))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req => req.reply(json(browseBody([]))),
    })

    visitStorage(`/storage/${OWNER_ID}/folder-a`)

    cy.location('pathname').should('eq', `/storage/${OWNER_ID}/folder-a/`)
    cy.contains('This folder is empty').should('exist')
  })

  it('shows a not-found message for a missing detail, never the no-access state', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      [`GET /storage/${OWNER_ID}/ghost`]: req => req.reply(apiError(404, 'NOT_FOUND', 'Item not found')),
    })

    visitStorage(`/storage/${OWNER_ID}/ghost`)

    cy.contains('Item not found').should('exist')
    cy.contains("You don't have access to storage").should('not.exist')
  })
})
