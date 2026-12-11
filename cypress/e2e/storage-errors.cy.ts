import {
  OTHER_OWNER_ID,
  OWNER_ID,
  apiError,
  browseBody,
  documentSummary,
  json,
  stubStorage,
  visitStorage,
} from './storage-helpers'

const ROOT = `/storage/${OWNER_ID}/`
const NO_ACCESS = "You don't have access to storage"

describe('Storage access & error semantics', () => {
  it('renders the no-access state for a non-entitled Principal with zero API calls', () => {
    let calls = 0
    cy.intercept('**/storage/**', (req) => {
      const url = new URL(req.url)
      if (url.origin === new URL(Cypress.config('baseUrl') ?? 'http://localhost:3000').origin) {
        req.continue()
        return
      }
      calls += 1
      req.reply(apiError(403, 'FORBIDDEN', 'Forbidden'))
    })

    visitStorage(ROOT, { entitlements: [] })

    cy.contains(NO_ACCESS).should('exist')
    cy.then(() => expect(calls, 'storage API calls').to.eq(0))
  })

  it('maps a 403 response to the no-access state, not a generic error', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(apiError(403, 'FORBIDDEN', 'Forbidden')),
    })

    visitStorage(ROOT)

    cy.contains(NO_ACCESS).should('exist')
    cy.contains('Request failed').should('not.exist')
  })

  it('maps a 403 on a detail deep-link to the no-access state', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      [`GET /storage/${OWNER_ID}/ghost`]: req => req.reply(apiError(403, 'FORBIDDEN', 'Forbidden')),
    })

    visitStorage(`/storage/${OWNER_ID}/ghost`)

    cy.contains(NO_ACCESS).should('exist')
    cy.contains('Request failed').should('not.exist')
  })

  it('maps a 404 response to the API message, never the no-access state', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(apiError(404, 'NOT_FOUND', 'Item not found')),
    })

    visitStorage(ROOT)

    cy.contains('Item not found').should('exist')
    cy.contains(NO_ACCESS).should('not.exist')
  })

  it('maps a 503 response to the API message', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req =>
        req.reply(apiError(503, 'SERVICE_UNAVAILABLE', 'Storage is temporarily unavailable')),
    })

    visitStorage(ROOT)

    cy.contains('Storage is temporarily unavailable').should('exist')
  })

  it('replaces a mismatched owner segment before any storage API call', () => {
    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
      [`GET /storage/${OTHER_OWNER_ID}`]: req => req.reply(json(browseBody([]))),
    })

    visitStorage(`/storage/${OTHER_OWNER_ID}/`)

    cy.location('pathname').should('eq', ROOT)
    cy.then(() => {
      expect(stub.requests.filter(request => request.includes(OTHER_OWNER_ID))).to.have.length(0)
      expect(stub.requests).to.include(`GET /storage/${OWNER_ID}`)
    })
  })

  it('surfaces an action-time 403 as the no-access state', () => {
    let listed = [documentSummary()]

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      // Entitlement lost mid-session: the delete is refused, not item-level.
      [`DELETE /storage/${OWNER_ID}/doc-1`]: req => req.reply(apiError(403, 'FORBIDDEN', 'Forbidden')),
    })

    visitStorage(ROOT)
    cy.get('[data-item-id="doc-1"] button[aria-label="Actions for notes.pdf"]').click()
    cy.contains('[role="menuitem"]', 'Delete permanently').click()
    cy.get('[role="dialog"]').contains('button', 'Delete').click({ force: true })

    cy.contains(NO_ACCESS).should('exist')
    cy.then(() => expect(listed).to.have.length(1))
  })

  it('reports a backend 400 when browsing a file with a trailing slash', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}/doc-1/`]: req =>
        req.reply(apiError(400, 'BAD_REQUEST', 'Item is not a folder')),
    })

    visitStorage(`${ROOT}doc-1/`)

    cy.contains('Item is not a folder').should('exist')
  })
})
