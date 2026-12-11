import type { StorageItemSummary } from '~/app/types/storage'
import {
  OWNER_ID,
  apiError,
  browseBody,
  detailBody,
  documentSummary,
  folderSummary,
  json,
  stubStorage,
  visitStorage,
} from './storage-helpers'

const ROOT = `/storage/${OWNER_ID}/`
const dialog = () => cy.get('[role="dialog"]')

// Nuxt UI's dialogs lock the body and never release `pointer-events: none` in
// Cypress 16's headless environment (no animation frames), so in-dialog clicks
// are forced. The app's own behavior is unchanged.
const clickInDialog = (label: string) => dialog().contains('button', label).click({ force: true })

describe('Storage actions', () => {
  it('creates a folder at the library root and refreshes the listing', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      'POST /storage/folders': (req) => {
        req.alias = 'createFolder'
        req.reply(json(detailBody(folderSummary({ item_id: 'folder-new', name: 'Archive' }))))
      },
    })

    visitStorage(ROOT)
    cy.contains('button', 'New folder').click()
    dialog().find('input[aria-label="Item name"]').type('Archive')
    clickInDialog('Create')

    // Root has no parent_id — the request must omit it entirely.
    cy.wait('@createFolder').its('request.body').should('deep.equal', { name: 'Archive' })
  })

  it('creates a folder inside the browsed folder with its item_id as parent', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req => req.reply(json(browseBody([]))),
      'POST /storage/folders': (req) => {
        req.alias = 'createFolder'
        req.reply(json(detailBody(folderSummary({ item_id: 'folder-new', name: 'Sub' }))))
      },
    })

    visitStorage(`${ROOT}folder-a/`)
    cy.contains('button', 'New folder').click()
    dialog().find('input[aria-label="Item name"]').type('Sub')
    clickInDialog('Create')

    cy.wait('@createFolder').its('request.body').should('deep.equal', { parent_id: 'folder-a', name: 'Sub' })
  })

  it('renames an item through the card menu', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      [`PATCH /storage/${OWNER_ID}/folder-a`]: (req) => {
        req.alias = 'rename'
        req.reply(json(detailBody(folderSummary())))
      },
    })

    visitStorage(ROOT)
    cy.get('[data-item-id="folder-a"] button[aria-label="Actions for Photos"]').click()
    cy.contains('[role="menuitem"]', 'Rename').click()
    dialog().find('input[aria-label="Item name"]').clear().type('Albums')
    clickInDialog('Save')

    cy.wait('@rename').its('request.body').should('deep.equal', { name: 'Albums' })
  })

  it('moves an item to a folder picked in the move dialog', () => {
    let listed: StorageItemSummary[] = [folderSummary(), documentSummary()]

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req => req.reply(json(browseBody([]))),
      [`PATCH /storage/${OWNER_ID}/doc-1`]: (req) => {
        req.alias = 'move'
        listed = listed.filter(item => item.item_id !== 'doc-1')
        req.reply(json(detailBody(documentSummary(), { parent_id: 'folder-a' })))
      },
    })

    visitStorage(ROOT)
    cy.get('[data-item-id="doc-1"] button[aria-label="Actions for notes.pdf"]').click()
    cy.contains('[role="menuitem"]', 'Move to…').click()

    dialog().contains('button', 'Photos').click({ force: true })
    clickInDialog('Move here')

    cy.wait('@move').its('request.body').should('deep.equal', { parent_id: 'folder-a' })
    cy.contains('notes.pdf').should('not.exist')
  })

  it('moves an item to the library root from the `/` destination', () => {
    let listed: StorageItemSummary[] = [documentSummary()]

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req => req.reply(json(browseBody(listed))),
      [`PATCH /storage/${OWNER_ID}/doc-1`]: (req) => {
        req.alias = 'move'
        listed = []
        req.reply(json(detailBody(documentSummary(), { parent_id: `ROOT#${OWNER_ID}` })))
      },
    })

    visitStorage(`${ROOT}folder-a/`)
    cy.get('[data-item-id="doc-1"] button[aria-label="Actions for notes.pdf"]').click()
    cy.contains('[role="menuitem"]', 'Move to…').click()

    // Root is a valid destination — no drilling required.
    dialog().contains('button', 'Move here').should('be.enabled')
    clickInDialog('Move here')

    cy.wait('@move').its('request.body').should('deep.equal', { move_to_root: true })
  })

  it('treats the dialog `/` as the library root after drilling into a folder', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req => req.reply(json(browseBody([documentSummary()]))),
      [`PATCH /storage/${OWNER_ID}/doc-1`]: (req) => {
        req.alias = 'move'
        req.reply(json(detailBody(documentSummary(), { parent_id: `ROOT#${OWNER_ID}` })))
      },
    })

    visitStorage(`${ROOT}folder-a/`)
    cy.get('[data-item-id="doc-1"] button[aria-label="Actions for notes.pdf"]').click()
    cy.contains('[role="menuitem"]', 'Move to…').click()

    // Drill one level deep, then reset to the library root via `/`.
    dialog().contains('button', 'Photos').click({ force: true })
    dialog().find('nav[aria-label="Destination breadcrumb"]').contains('button', '/').click({ force: true })
    clickInDialog('Move here')

    cy.wait('@move').its('request.body').should('deep.equal', { move_to_root: true })
  })

  it('deletes an item after confirmation', () => {
    let listed: StorageItemSummary[] = [documentSummary()]

    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      [`DELETE /storage/${OWNER_ID}/doc-1`]: (req) => {
        listed = []
        req.reply({ statusCode: 204, body: '' })
      },
    })

    visitStorage(ROOT)
    cy.get('[data-item-id="doc-1"] button[aria-label="Actions for notes.pdf"]').click()
    cy.contains('[role="menuitem"]', 'Delete permanently').click()
    clickInDialog('Delete')

    cy.then(() => expect(stub.requests).to.include(`DELETE /storage/${OWNER_ID}/doc-1`))
    cy.contains('notes.pdf').should('not.exist')
  })

  it('shows the folder-not-empty dialog on 409 and keeps the item', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      [`DELETE /storage/${OWNER_ID}/folder-a`]: req =>
        req.reply(apiError(409, 'FOLDER_NOT_EMPTY', 'Folder is not empty')),
    })

    visitStorage(ROOT)
    cy.get('[data-item-id="folder-a"] button[aria-label="Actions for Photos"]').click()
    cy.contains('[role="menuitem"]', 'Delete permanently').click()
    clickInDialog('Delete')

    cy.contains("This folder isn't empty").should('exist')
    cy.get('[data-item-id="folder-a"]').should('exist')
  })

  it('moves an item to trash after confirmation', () => {
    let listed: StorageItemSummary[] = [documentSummary()]

    const stub = stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      [`POST /storage/${OWNER_ID}/doc-1/trash`]: (req) => {
        listed = []
        req.reply(json(detailBody(documentSummary(), { trash: true })))
      },
    })

    visitStorage(ROOT)
    cy.get('[data-item-id="doc-1"] button[aria-label="Actions for notes.pdf"]').click()
    cy.contains('[role="menuitem"]', 'Trash').click()
    clickInDialog('Move to trash')

    cy.then(() => expect(stub.requests).to.include(`POST /storage/${OWNER_ID}/doc-1/trash`))
    cy.contains('notes.pdf').should('not.exist')
  })

  it('bulk-deletes selected items and renders per-item results', () => {
    let listed: StorageItemSummary[] = [folderSummary(), documentSummary()]

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      'POST /storage/bulk': (req) => {
        req.alias = 'bulk'
        listed = listed.filter(item => item.item_id === 'folder-a')
        req.reply(
          json({
            results: [
              { item_id: 'folder-a', status: 'failed', error: 'Folder is not empty' },
              { item_id: 'doc-1', status: 'ok' },
            ],
          }),
        )
      },
    })

    visitStorage(ROOT)
    cy.contains('button', 'Select').click()
    cy.get('input[aria-label="Select Photos"]').check({ force: true })
    cy.get('input[aria-label="Select notes.pdf"]').check({ force: true })
    cy.contains('2 selected').should('exist')

    cy.contains('button', 'Delete').click()
    clickInDialog('Delete')

    cy.wait('@bulk').its('request.body').should('deep.equal', { action: 'delete', items: ['folder-a', 'doc-1'] })

    cy.contains('Bulk results').should('exist')
    cy.contains('Photos — Folder is not empty').should('exist')
  })

  it('bulk-trashes selected items and renders per-item results', () => {
    let listed: StorageItemSummary[] = [folderSummary(), documentSummary({ item_id: 'doc-1', name: 'notes.pdf' })]

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      'POST /storage/bulk': (req) => {
        req.alias = 'bulkTrash'
        // The service decides: a non-empty folder is a per-item failure inside a 200.
        listed = listed.filter(item => item.item_id === 'folder-a')
        req.reply(
          json({
            results: [
              { item_id: 'folder-a', status: 'failed', error: 'Folder is not empty' },
              { item_id: 'doc-1', status: 'ok' },
            ],
          }),
        )
      },
    })

    visitStorage(ROOT)
    cy.contains('button', 'Select').click()
    cy.get('input[aria-label="Select Photos"]').check({ force: true })
    cy.get('input[aria-label="Select notes.pdf"]').check({ force: true })

    cy.contains('button', 'Trash').click()
    clickInDialog('Move to trash')

    cy.wait('@bulkTrash').its('request.body').should('deep.equal', { action: 'trash', items: ['folder-a', 'doc-1'] })

    // No client-side re-derivation: both rows are the server's, verbatim.
    cy.contains('Bulk results').should('exist')
    cy.contains('Photos — Folder is not empty').should('exist')
    cy.contains('notes.pdf — done').should('exist')
    // The ok item leaves the grid; the failed one stays put.
    cy.get('[data-item-id="doc-1"]').should('not.exist')
    cy.get('[data-item-id="folder-a"]').should('exist')
  })

  it('selects every visible item and batches the action to the request limit', () => {
    // A full page is 50 items but one bulk request only takes 25.
    let listed: StorageItemSummary[] = Array.from({ length: 27 }, (_, index) =>
      documentSummary({ item_id: `doc-${index}`, name: `file-${index}.pdf` }),
    )
    const bodies: { action: string; items: string[] }[] = []

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      'POST /storage/bulk': (req) => {
        const body = req.body as { action: string; items: string[] }
        bodies.push(body)
        listed = listed.filter(item => !body.items.includes(item.item_id))
        req.reply(json({ results: body.items.map(itemId => ({ item_id: itemId, status: 'ok' })) }))
      },
    })

    visitStorage(ROOT)
    cy.contains('button', 'Select').click()
    cy.contains('button', 'Select all').click()
    cy.contains('27 selected').should('exist')

    // The toggle flips to Clear and empties the selection.
    cy.contains('button', 'Clear').click()
    cy.contains('0 selected').should('exist')
    cy.contains('button', 'Select all').click()

    cy.contains('button', 'Delete').click()
    clickInDialog('Delete')

    cy.then(() => {
      expect(bodies, 'batched bulk requests').to.have.length(2)
      expect(bodies[0]!.action).to.eq('delete')
      expect(bodies[0]!.items).to.have.length(25)
      expect(bodies[1]!.items).to.have.length(2)
      expect([...new Set([...bodies[0]!.items, ...bodies[1]!.items])], 'every item covered once').to.have.length(27)
    })
  })

  it('bulk-moves selected items to a folder', () => {
    let listed: StorageItemSummary[] = [folderSummary(), documentSummary()]

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody(listed))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req => req.reply(json(browseBody([]))),
      'POST /storage/bulk': (req) => {
        req.alias = 'bulkMove'
        listed = listed.filter(item => item.item_id !== 'doc-1')
        req.reply(json({ results: [{ item_id: 'doc-1', status: 'ok' }] }))
      },
    })

    visitStorage(ROOT)
    cy.contains('button', 'Select').click()
    cy.get('input[aria-label="Select notes.pdf"]').check({ force: true })
    cy.contains('button', 'Move to…').click()

    dialog().contains('button', 'Photos').click({ force: true })
    clickInDialog('Move here')

    cy.wait('@bulkMove').its('request.body').should('deep.equal', {
      action: 'move',
      items: ['doc-1'],
      parent_id: 'folder-a',
    })
  })

  it('bulk-moves selected items to the library root', () => {
    let listed: StorageItemSummary[] = [documentSummary()]

    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      [`GET /storage/${OWNER_ID}/folder-a/`]: req => req.reply(json(browseBody(listed))),
      'POST /storage/bulk': (req) => {
        req.alias = 'bulkMove'
        listed = []
        req.reply(json({ results: [{ item_id: 'doc-1', status: 'ok' }] }))
      },
    })

    visitStorage(`${ROOT}folder-a/`)
    cy.contains('button', 'Select').click()
    cy.get('input[aria-label="Select notes.pdf"]').check({ force: true })
    cy.contains('button', 'Move to…').click()
    clickInDialog('Move here')

    cy.wait('@bulkMove').its('request.body').should('deep.equal', {
      action: 'move',
      items: ['doc-1'],
      move_to_root: true,
    })
  })

  it('refuses to trash a non-empty folder and keeps it in place', () => {
    stubStorage({
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([folderSummary()]))),
      [`POST /storage/${OWNER_ID}/folder-a/trash`]: req =>
        req.reply(apiError(409, 'FOLDER_NOT_EMPTY', 'Folder is not empty')),
    })

    visitStorage(ROOT)
    cy.get('[data-item-id="folder-a"] button[aria-label="Actions for Photos"]').click()
    cy.contains('[role="menuitem"]', 'Trash').click()

    // No obsolete "children are hidden" copy — the folder is simply refused.
    cy.contains('"Photos" will be moved to trash.').should('exist')
    clickInDialog('Move to trash')

    cy.contains("This folder isn't empty").should('exist')
    cy.get('[data-item-id="folder-a"]').should('exist')
  })
})
