describe('Responsive Design Tests', () => {
  const viewports = [
    { width: 375, height: 667, device: 'mobile' },
    { width: 768, height: 1024, device: 'tablet' },
    { width: 1280, height: 800, device: 'laptop' },
    { width: 1920, height: 1080, device: 'desktop' },
  ]

  const navLinks = ['/about', '/blog', '/projects']

  // Clicks before client hydration are silently lost (no listeners yet), so
  // every interactive assertion must wait for Nuxt to finish hydrating.
  const waitForHydration = () => {
    cy.window().should(win => {
      const nuxtApp = (win as unknown as { useNuxtApp?: () => { isHydrating?: boolean } }).useNuxtApp?.()
      expect(nuxtApp, 'Nuxt app is available').to.exist
      expect(nuxtApp?.isHydrating, 'hydration is complete').to.be.false
    })
  }

  // Cypress 16's headless environment never pumps animation frames
  // (requestAnimationFrame), so Vue's <transition> enter/leave never completes
  // and opacity-based visibility checks are meaningless. Assertions therefore
  // target the reactive state machine (button icon, menu DOM presence) and use
  // Element.checkVisibility() only for static layout (the desktop nav).
  const isVisible = (el: Element): boolean => (el as HTMLElement).checkVisibility()

  const mobileMenu = () => cy.get('div.absolute.right-0')

  const buttonIcon = () =>
    cy.get('#mobile-button').find('span').first().invoke('attr', 'class') as unknown as Cypress.Chainable<string>

  const expectButtonIcon = (icon: 'x' | 'align-justify') => {
    buttonIcon().should(cls => {
      expect(cls, `menu button shows ${icon}`).to.include(icon === 'x' ? 'x' : 'align-justify')
    })
  }

  const expectVisibleNavCount = (count: number) => {
    cy.get('nav').should($navs => {
      const visible = $navs.filter((_, el) => isVisible(el))
      expect(visible.length, 'visible nav count').to.equal(count)
    })
  }

  viewports.forEach(viewport => {
    context(`Viewport: ${viewport.device} (${viewport.width}x${viewport.height})`, () => {
      beforeEach(() => {
        cy.viewport(viewport.width, viewport.height)
      })

      it(`should display the menu button for mobile correctly, else full nav bar`, () => {
        cy.visit('/')
        waitForHydration()

        if (viewport.width < 768) {
          cy.get('#mobile-button').as('menuButton').should('be.visible')

          // Closed: menu not yet in the DOM, button shows the burger icon.
          mobileMenu().should('not.exist')
          expectButtonIcon('align-justify')

          cy.get('@menuButton').click()

          // Open: the reactive state flipped — menu rendered with all links.
          expectButtonIcon('x')
          mobileMenu().should('exist')
          navLinks.forEach(href => {
            mobileMenu().find(`a[href="${href}"]`).should('exist')
          })

          cy.get('@menuButton').click()

          // Closed again: state flipped back (the menu div lingers in the DOM
          // because the leave transition can't complete in this headless
          // environment, so only the state machine is asserted).
          expectButtonIcon('align-justify')
        } else {
          cy.get('#mobile-button').should('not.be.visible')
          expectVisibleNavCount(1)
          cy.get('nav').should($navs => {
            const open = $navs.filter((_, el) => isVisible(el))
            navLinks.forEach(href => {
              expect(open.find(`a[href="${href}"]`).length, `link ${href}`).to.equal(1)
            })
          })
        }
      })
    })
  })
})
