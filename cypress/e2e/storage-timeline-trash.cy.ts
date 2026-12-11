import type { StorageItemSummary } from '~/app/types/storage'
import {
  OWNER_ID,
  TODAY,
  TWO_DAYS_AGO,
  apiError,
  browseBody,
  dayLabel,
  detailBody,
  documentSummary,
  imageSummary,
  json,
  stubStorage,
  visitStorage,
} from './storage-helpers'

/** A data-URI image with known intrinsic dimensions, so tiles can be measured. */
function imageOf(width: number, height: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#888"/></svg>`
  return `data:image/svg+xml;base64,${btoa(svg)}`
}

const TIMELINE = `/storage/${OWNER_ID}/media`
const TRASH = `/storage/${OWNER_ID}/trash`
const dialog = () => cy.get('[role="dialog"]')

describe('Storage timeline', () => {
  it('groups by sort_date and appends the next page without duplicating items', () => {
    const stub = stubStorage({
      [`GET ${TIMELINE}`]: (req, url) => {
        if (url.searchParams.get('cursor') === 'media-2') {
          req.reply(
            json({
              items: [
                // The same item re-indexed with a newer capture date: it must move
                // to today's group and still render exactly once.
                imageSummary({ sort_date: TODAY }),
                imageSummary({ item_id: 'image-2', name: 'sunset.jpg', sort_date: TWO_DAYS_AGO }),
              ],
              next_cursor: null,
            }),
          )
          return
        }

        req.reply(json({ items: [imageSummary({ sort_date: TWO_DAYS_AGO })], next_cursor: 'media-2' }))
      },
    })

    visitStorage(TIMELINE)

    // Thumbnail-only tiles: the grid carries no name text.
    cy.get('[data-item-id="image-2"]').should('exist')
    cy.contains('sunset.jpg').should('not.exist')
    cy.get('[data-item-id="image-1"]').should('have.length', 1)

    // Re-sorted: today's group is first because the merged item is newer.
    cy.get('section h2').first().should('contain.text', dayLabel(TODAY))
    cy.contains(dayLabel(TWO_DAYS_AGO)).should('exist')

    cy.then(() => expect(stub.requests).to.include(`GET ${TIMELINE}?cursor=media-2`))
  })

  it('renders a thumbnail tile per item and an icon tile for videos', () => {
    stubStorage({
      [`GET ${TIMELINE}`]: req =>
        req.reply(
          json({
            items: [
              imageSummary(),
              imageSummary({
                item_id: 'video-1',
                name: 'clip.mp4',
                media_type: 'Video',
                content_type: 'video/mp4',
                thumbnail_state: 'NONE',
                thumbnail_url: undefined,
              }),
            ],
            next_cursor: null,
          }),
        ),
    })

    visitStorage(TIMELINE)

    cy.get('[data-item-id="image-1"] img').should('have.attr', 'loading', 'lazy')
    cy.get('[data-item-id="video-1"] img').should('not.exist')
  })

  it('renders each tile from the full image at its real aspect ratio', () => {
    const wide = imageOf(40, 20)
    const tall = imageOf(20, 40)

    stubStorage({
      [`GET ${TIMELINE}`]: req =>
        req.reply(
          json({
            items: [
              // Small source: the pipeline never makes a derivative, so a
              // thumbnail-only grid would show a permanent placeholder.
              imageSummary({ item_id: 'wide', name: 'wide.png', file_url: wide, thumbnail_state: 'NONE', thumbnail_url: undefined }),
              // Has a derivative the tile must ignore in favour of the full image.
              imageSummary({ item_id: 'tall', name: 'tall.png', file_url: tall, thumbnail_url: imageOf(4, 4) }),
            ],
            next_cursor: null,
          }),
        ),
    })

    visitStorage(TIMELINE)

    cy.get('[data-item-id="wide"] img').should('have.attr', 'src', wide)
    cy.get('[data-item-id="tall"] img').should('have.attr', 'src', tall)

    // Measured from the loaded image, not fixed at 1:1.
    cy.get('[data-item-id="wide"]').should('have.attr', 'style').and('contain', 'aspect-ratio: 2')
    cy.get('[data-item-id="tall"]').should('have.attr', 'style').and('contain', 'aspect-ratio: 0.5')
  })

  it('justifies rows like Google Photos: equal heights, rows fill, ratios intact', () => {
    // 8 landscape (4:3) photos in one day, plus a lone 16:9 panorama in its own day.
    const landscapes = Array.from({ length: 8 }, (_, index) =>
      imageSummary({
        item_id: `land-${index}`,
        name: `land-${index}.jpg`,
        file_url: imageOf(40, 30),
        sort_date: TODAY,
        thumbnail_state: 'NONE',
        thumbnail_url: undefined,
      }),
    )
    const panorama = imageSummary({
      item_id: 'solo',
      name: 'panorama.jpg',
      file_url: imageOf(32, 18),
      sort_date: TWO_DAYS_AGO,
      thumbnail_state: 'NONE',
      thumbnail_url: undefined,
    })

    stubStorage({
      [`GET ${TIMELINE}`]: req => req.reply(json({ items: [...landscapes, panorama], next_cursor: null })),
    })

    visitStorage(TIMELINE)

    cy.get('[data-item-id^="land-"]').should(($tiles) => {
      const boxes = [...$tiles].map(tile => tile.getBoundingClientRect())

      // Every photo keeps its 4:3 proportions — no cropping, no squashing.
      for (const box of boxes) expect(box.width / box.height).to.be.closeTo(4 / 3, 0.06)

      // The group wraps onto several rows instead of collapsing into one line.
      const tops = [...new Set(boxes.map(box => Math.round(box.top)))]
      expect(tops.length, 'rows in the day group').to.be.greaterThan(1)

      // Within a row every photo shares one height (that is what "justified" means).
      for (const top of tops) {
        const heights = boxes.filter(box => Math.round(box.top) === top).map(box => box.height)
        expect(Math.max(...heights) - Math.min(...heights), 'row height spread').to.be.lessThan(1.5)
        // Rows are a normal photo-grid height, not a single tiny strip.
        expect(Math.max(...heights), 'row height').to.be.within(150, 300)
      }

      // Every row but the final one is flush with the grid edges (2px gutters).
      const gridWidth = $tiles[0]!.parentElement!.getBoundingClientRect().width
      const lastTop = Math.max(...tops)
      for (const top of tops.filter(value => value !== lastTop)) {
        const row = boxes.filter(box => Math.round(box.top) === top)
        const rowWidth = row.reduce((sum, box) => sum + box.width, 0) + (row.length - 1) * 2
        expect(rowWidth, 'row fills the grid width').to.be.closeTo(gridWidth, 3)
      }
    })

    cy.get('[data-item-id="solo"]').should(($tile) => {
      const box = $tile[0]!.getBoundingClientRect()
      const gridWidth = $tile[0]!.parentElement!.getBoundingClientRect().width

      expect(box.width / box.height).to.be.closeTo(16 / 9, 0.06)
      // An under-filled row keeps the standard height: a 4K panorama must not
      // blow up to fill the viewport width.
      expect(box.width).to.be.lessThan(gridWidth * 0.6)
    })
  })

  it('shows an actionable empty state when there are no images', () => {
    stubStorage({
      [`GET ${TIMELINE}`]: req => req.reply(json({ items: [], next_cursor: null })),
    })

    visitStorage(TIMELINE)
    cy.contains('No photos or videos yet').should('exist')
  })
})

describe('Storage trash', () => {
  it('lists trashed items flat and restores one', () => {
    let listed: StorageItemSummary[] = [documentSummary({ name: 'trashed.pdf', item_id: 'doc-9' })]

    const stub = stubStorage({
      [`GET ${TRASH}`]: req => req.reply(json({ items: listed, next_cursor: null })),
      [`POST /storage/${OWNER_ID}/doc-9/restore`]: (req) => {
        listed = []
        req.reply(json(detailBody(documentSummary(), { trash: false })))
      },
    })

    visitStorage(TRASH)
    cy.contains('trashed.pdf').should('exist')

    cy.get('[data-item-id="doc-9"]').contains('button', 'Restore').click()
    cy.then(() => expect(stub.requests).to.include(`POST /storage/${OWNER_ID}/doc-9/restore`))
    cy.contains('trashed.pdf').should('not.exist')
    cy.contains('Trash is empty').should('exist')
  })

  it('permanently deletes a trashed item after confirmation', () => {
    let listed: StorageItemSummary[] = [documentSummary({ name: 'trashed.pdf', item_id: 'doc-9' })]

    const stub = stubStorage({
      [`GET ${TRASH}`]: req => req.reply(json({ items: listed, next_cursor: null })),
      [`DELETE /storage/${OWNER_ID}/doc-9`]: (req) => {
        listed = []
        req.reply({ statusCode: 204, body: '' })
      },
    })

    visitStorage(TRASH)
    cy.contains('button', 'Delete').click()
    dialog().contains('button', 'Delete').click({ force: true })

    cy.then(() => expect(stub.requests).to.include(`DELETE /storage/${OWNER_ID}/doc-9`))
    cy.contains('trashed.pdf').should('not.exist')
  })

  it('bulk-restores selected trashed items', () => {
    let listed: StorageItemSummary[] = [
      documentSummary({ item_id: 'doc-1', name: 'a.pdf' }),
      documentSummary({ item_id: 'doc-2', name: 'b.pdf' }),
      documentSummary({ item_id: 'doc-3', name: 'c.pdf' }),
    ]

    stubStorage({
      [`GET ${TRASH}`]: req => req.reply(json({ items: listed, next_cursor: null })),
      'POST /storage/bulk': (req) => {
        req.alias = 'bulkRestore'
        listed = listed.filter(item => item.item_id === 'doc-2' || item.item_id === 'doc-3')
        req.reply(
          json({
            results: [
              { item_id: 'doc-1', status: 'ok' },
              { item_id: 'doc-2', status: 'failed', error: 'Item is not in the trash' },
            ],
          }),
        )
      },
    })

    visitStorage(TRASH)
    cy.contains('button', 'Select').click()
    cy.get('input[aria-label="Select a.pdf"]').check({ force: true })
    cy.get('input[aria-label="Select b.pdf"]').check({ force: true })
    cy.get('button[aria-label="Restore selected"]').click()

    cy.wait('@bulkRestore').its('request.body').should('deep.equal', { action: 'restore', items: ['doc-1', 'doc-2'] })

    // Server verdicts, verbatim.
    cy.contains('a.pdf — done').should('exist')
    cy.contains('b.pdf — Item is not in the trash').should('exist')

    // Only the ok row leaves the trash list.
    cy.get('[data-item-id="doc-1"]').should('not.exist')
    cy.get('[data-item-id="doc-2"]').should('exist')
  })

  it('selects all trashed items and batches the restore request', () => {
    let listed: StorageItemSummary[] = Array.from({ length: 27 }, (_, index) =>
      documentSummary({ item_id: `doc-${index}`, name: `file-${index}.pdf` }),
    )
    const bodies: { action: string; items: string[] }[] = []

    stubStorage({
      [`GET ${TRASH}`]: req => req.reply(json({ items: listed, next_cursor: null })),
      'POST /storage/bulk': (req) => {
        const body = req.body as { action: string; items: string[] }
        bodies.push(body)
        listed = listed.filter(item => !body.items.includes(item.item_id))
        req.reply(json({ results: body.items.map(itemId => ({ item_id: itemId, status: 'ok' })) }))
      },
    })

    visitStorage(TRASH)
    cy.contains('button', 'Select').click()
    cy.get('button[aria-label="Select all trashed items"]').click()
    cy.contains('27 selected').should('exist')

    cy.get('button[aria-label="Restore selected"]').click()

    cy.then(() => {
      expect(bodies, 'batched restore requests').to.have.length(2)
      expect(bodies[0]!.action).to.eq('restore')
      expect(bodies[0]!.items).to.have.length(25)
      expect(bodies[1]!.items).to.have.length(2)
    })
  })

  it('paginates the trash list', () => {
    stubStorage({
      [`GET ${TRASH}`]: (req, url) => {
        if (url.searchParams.get('cursor') === 'trash-2') {
          req.reply(json({ items: [documentSummary({ item_id: 'doc-2', name: 'second.pdf' })], next_cursor: null }))
          return
        }
        req.reply(json({ items: [documentSummary({ item_id: 'doc-1', name: 'first.pdf' })], next_cursor: 'trash-2' }))
      },
    })

    visitStorage(TRASH)
    cy.contains('first.pdf').should('exist')
    cy.contains('button', 'Load more').click()
    cy.contains('second.pdf').should('exist')
  })

  it('never sends a browse request for the trash route', () => {
    const stub = stubStorage({
      [`GET ${TRASH}`]: req => req.reply(json({ items: [], next_cursor: null })),
      [`GET /storage/${OWNER_ID}`]: req => req.reply(json(browseBody([]))),
    })

    visitStorage(TRASH)
    cy.contains('Trash is empty').should('exist')

    cy.then(() => expect(stub.requests).to.deep.equal([`GET ${TRASH}`]))
  })

  it('shows the retention copy and disables Empty trash when there is nothing to purge', () => {
    stubStorage({
      [`GET ${TRASH}`]: req => req.reply(json({ items: [], next_cursor: null })),
    })

    visitStorage(TRASH)
    cy.contains('Items are permanently deleted 30 days after trashing.').should('exist')
    cy.contains('button', 'Empty trash').should('be.disabled')
  })

  it('empties the trash by looping until the service stops truncating', () => {
    let calls = 0

    const stub = stubStorage({
      [`GET ${TRASH}`]: req =>
        req.reply(json({ items: [documentSummary({ item_id: 'doc-9', name: 'trashed.pdf' })], next_cursor: null })),
      [`POST /storage/${OWNER_ID}/trash/purge`]: (req) => {
        calls += 1
        req.reply(
          json(
            calls === 1
              ? { deleted: 2, failed: [{ item_id: 'doc-9', error: 'Access denied' }], truncated: true }
              : { deleted: 1, failed: [], truncated: false },
          ),
        )
      },
    })

    visitStorage(TRASH)
    cy.contains('button', 'Empty trash').click()
    dialog().contains('button', 'Delete all').click({ force: true })

    cy.contains('Deleted 3 items.').should('exist')
    cy.contains('doc-9 — Access denied').should('exist')
    cy.then(() => {
      expect(stub.requests.filter(request => request.endsWith('/trash/purge')), 'purge calls').to.have.length(2)
    })

    // Dismissible, and it stays dismissed.
    cy.contains('button', 'Dismiss').click()
    cy.contains('Deleted 3 items.').should('not.exist')
  })

  it('restores the whole trash by looping until the service stops truncating', () => {
    let calls = 0

    const stub = stubStorage({
      [`GET ${TRASH}`]: req =>
        req.reply(json({ items: [documentSummary({ item_id: 'doc-9', name: 'trashed.pdf' })], next_cursor: null })),
      [`POST /storage/${OWNER_ID}/trash/restore`]: (req) => {
        calls += 1
        req.reply(
          json(
            calls === 1
              ? { restored: 2, failed: [{ item_id: 'doc-8', error: 'Item is not in the trash' }], truncated: true }
              : { restored: 1, failed: [], truncated: false },
          ),
        )
      },
    })

    visitStorage(TRASH)
    cy.contains('button', 'Restore all').click()

    cy.contains('Restored 3 items.').should('exist')
    cy.contains('doc-8 — Item is not in the trash').should('exist')
    cy.contains('button', 'Restore all').should('be.enabled')
    cy.then(() => {
      expect(stub.requests.filter(request => request.endsWith('/trash/restore')), 'restore calls').to.have.length(2)
    })
  })

  it('surfaces the partial purge result when a mid-loop call fails', () => {
    let calls = 0

    stubStorage({
      [`GET ${TRASH}`]: req =>
        req.reply(json({ items: [documentSummary({ item_id: 'doc-9', name: 'trashed.pdf' })], next_cursor: null })),
      [`POST /storage/${OWNER_ID}/trash/purge`]: (req) => {
        calls += 1
        req.reply(
          calls === 1
            ? json({ deleted: 2, failed: [{ item_id: 'doc-9', error: 'Access denied' }], truncated: true })
            : apiError(503, 'SERVICE_UNAVAILABLE', 'Storage is temporarily unavailable'),
        )
      },
    })

    visitStorage(TRASH)
    cy.contains('button', 'Empty trash').click()
    dialog().contains('button', 'Delete all').click({ force: true })

    // Partial counts and failures survive the abort, and the button is usable again.
    cy.contains('Deleted 2 items.').should('exist')
    cy.contains('doc-9 — Access denied').should('exist')
    cy.contains('Storage is temporarily unavailable').should('exist')
    cy.contains('button', 'Empty trash').should('be.enabled')
  })

  it('stops at the purge call cap and asks the user to try again', () => {
    const stub = stubStorage({
      [`GET ${TRASH}`]: req =>
        req.reply(json({ items: [documentSummary({ item_id: 'doc-9', name: 'trashed.pdf' })], next_cursor: null })),
      [`POST /storage/${OWNER_ID}/trash/purge`]: req =>
        req.reply(json({ deleted: 1, failed: [], truncated: true })),
    })

    visitStorage(TRASH)
    cy.contains('button', 'Empty trash').click()
    dialog().contains('button', 'Delete all').click({ force: true })

    cy.contains('Some items could not be deleted — try again.', { timeout: 30000 }).should('exist')
    cy.then(() => {
      expect(stub.requests.filter(request => request.endsWith('/trash/purge')), 'capped purge calls').to.have.length(100)
    })
  })
})
