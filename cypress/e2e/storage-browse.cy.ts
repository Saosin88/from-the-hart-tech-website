import {
  OWNER_ID,
  browseBody,
  documentSummary,
  expectStorageCalls,
  folderSummary,
  imageSummary,
  json,
  stubStorage,
  visitStorage,
} from './storage-helpers'

describe('Storage browse', () => {
  it('renders the root listing and calls the browse endpoint exactly once', () => {
    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req =>
        req.reply(json(browseBody([folderSummary(), imageSummary(), documentSummary()]))),
    })

    visitStorage(`/storage/${OWNER_ID}/`)

    cy.contains('Photos').should('exist')
    cy.contains('beach.jpg').should('exist')
    cy.contains('notes.pdf').should('exist')
    cy.contains('a', 'My Storage').should('have.attr', 'href', `/storage/${OWNER_ID}/`)

    expectStorageCalls(stub, 1)
  })

  it('navigates into a folder by item_id and renders the API breadcrumb', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req =>
        req.reply(
          json(
            browseBody([imageSummary()], {
              breadcrumb: [{ item_id: 'folder-a', name: 'Photos' }],
            }),
          ),
        ),
    })

    visitStorage(`/storage/${OWNER_ID}/`)
    cy.contains('Photos').click()

    cy.location('pathname').should('eq', `/storage/${OWNER_ID}/folder-a/`)
    cy.contains('beach.jpg').should('exist')

    // Breadcrumb name comes from the response, not the URL.
    cy.get('nav[aria-label="Breadcrumb"]').within(() => {
      cy.contains('Photos').should('exist')
    })
  })

  it('renders a thumbnail when present and falls back to an icon otherwise', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([imageSummary(), documentSummary()]))),
    })

    visitStorage(`/storage/${OWNER_ID}/`)

    cy.get('[data-item-id="image-1"] img').should('exist')
    cy.get('[data-item-id="doc-1"] img').should('not.exist')
    cy.get('[data-item-id="doc-1"]').find('svg, span').should('have.length.at.least', 1)
  })

  it('falls back to the full image when the service will never make a thumbnail', () => {
    const full = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMCIgaGVpZ2h0PSIyMCI+PHJlY3Qgd2lkdGg9IjIwIiBoZWlnaHQ9IjIwIiBmaWxsPSIjODg4Ii8+PC9zdmc+'

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req =>
        req.reply(
          json(
            browseBody([
              // NONE: the source is small enough that no derivative is ever made.
              imageSummary({ item_id: 'small', name: 'small.jpg', thumbnail_state: 'NONE', thumbnail_url: undefined, file_url: full }),
              // PENDING: a derivative is on its way — keep the icon and wait.
              imageSummary({ item_id: 'pending', name: 'pending.jpg', thumbnail_state: 'PENDING', thumbnail_url: undefined, file_url: full }),
              // NONE but not an image: never load a file_url into an <img>.
              documentSummary({ item_id: 'doc', name: 'doc.pdf', thumbnail_state: 'NONE', thumbnail_url: undefined, file_url: full }),
            ]),
          ),
        ),
    })

    visitStorage(`/storage/${OWNER_ID}/`)

    cy.get('[data-item-id="small"] img').should('have.attr', 'src', full)
    cy.get('[data-item-id="pending"] img').should('not.exist')
    cy.get('[data-item-id="doc"] img').should('not.exist')
  })

  it('appends the next page using the cursor verbatim', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: (req, url) => {
        if (url.searchParams.get('cursor') === 'cursor-1') {
          req.reply(json(browseBody([documentSummary()], { next_cursor: null, child_count: 2 })))
          return
        }
        req.reply(json(browseBody([folderSummary()], { next_cursor: 'cursor-1', child_count: 2 })))
      },
    })

    visitStorage(`/storage/${OWNER_ID}/`)
    cy.contains('Photos').should('exist')
    cy.contains('button', 'Load more').click()

    cy.contains('notes.pdf').should('exist')
    cy.contains('button', 'Load more').should('not.exist')
  })

  it('filters the loaded page without any network request', () => {
    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req =>
        req.reply(json(browseBody([folderSummary(), imageSummary(), documentSummary()]))),
    })

    visitStorage(`/storage/${OWNER_ID}/`)
    cy.contains('beach.jpg').should('exist')

    cy.get('input[aria-label="Filter items by name"]').type('beach')

    cy.contains('beach.jpg').should('exist')
    cy.contains('notes.pdf').should('not.exist')

    expectStorageCalls(stub, 1)
  })

  it('renders a folder stubbed without content_type, discriminating by kind', () => {
    // The hardening wire omits `content_type` for folders.
    cy.then(() => expect(folderSummary(), 'folder summaries carry no content_type').to.not.have.property('content_type'))

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary(), documentSummary()]))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req => req.reply(json(browseBody([]))),
    })

    visitStorage(`/storage/${OWNER_ID}/`)

    // Folder → navigates; file → opens the viewer.
    cy.get('[data-item-id="folder-a"]').should('exist')
    cy.get('[data-item-id="folder-a"] img').should('not.exist')
    cy.get('[data-item-id="doc-1"] img').should('not.exist')
    cy.contains('Photos').click()
    cy.location('pathname').should('eq', `/storage/${OWNER_ID}/folder-a/`)
  })

  it('shows an actionable empty state for an empty folder', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
    })

    visitStorage(`/storage/${OWNER_ID}/`)

    cy.contains('This folder is empty').should('exist')
  })
})
