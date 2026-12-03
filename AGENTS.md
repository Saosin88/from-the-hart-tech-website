# From The Hart Tech Website

> **Hierarchy:** Service-specific rules for the website. Extends [master AGENTS.md](../AGENTS.md).
> Rules here take precedence over both master and personal AGENTS.md.
> **Stack:** Nuxt 3 + Vue 3 + S3/CloudFront. When reading the master AGENTS.md, Rust/TS/Terraform sections apply to other services.
>
> **Hybrid SSG/SPA — no runtime SSR.** `/`, `/about/**`, `/blog/**`, `/projects/**` are prerendered at build time; `/auth/**`, `/identity/**`, `/user/**`, `/storage/**` render client-side via the SPA fallback (CloudFront Function + `404.html`). `.output/public` (from `npm run generate`) is the only production artifact; `.output/server` (from `npm run build`) is never shipped and is not representative of production.
> Domain glossary: [CONTEXT.md](./CONTEXT.md).

## Tech Stack

- **Framework:** Nuxt 3 + Vue 3 Composition API (`<script setup lang="ts">`)
- **Styling:** Tailwind CSS + Nuxt UI v4
- **Content:** Nuxt Content v3 (Markdown in `content/blog/`)
- **Images:** `@nuxt/image`
- **SEO:** `@nuxtjs/sitemap`
- **Bot Protection:** `@nuxtjs/turnstile` (Cloudflare Turnstile)
- **Testing:** Cypress (E2E)
- **Deploy:** S3 + CloudFront, provisioned via Terraform (in this repo)

## Common Commands

```bash
npm install              # Install deps
npm run dev              # Dev server at localhost:3000
npm run generate         # Static site → .output/public — THE deploy artifact (verify before deploying)
npm run build            # Compile check only (nuxt build) — its .output/server is never shipped
npm run serve            # Serve static output locally
npm run cypress          # Run E2E tests (Chromium)
```

## Directory Notes

```
app/
├── components/          # Auto-imported Vue components
│   ├── about/           # About page sections
│   ├── auth/            # Auth UI (modals, etc.)
│   ├── content/         # Blog rendering components
│   ├── projects/        # Project display components
│   └── storage/         # Storage UI components
├── composables/         # Auto-imported composables
├── layouts/             # Page layouts
├── pages/               # File-based routing
│   ├── auth/            # Auth pages (login, register, verify, reset)
│   ├── blog/[...slug]   # Dynamic blog post routes
│   ├── storage/[...path] # Dynamic storage routes
│   └── user/            # User profile pages
├── app.vue              # Root component
└── error.vue            # Error page
content/
└── blog/                # Markdown blog posts with YAML frontmatter
cypress/e2e/             # E2E test specs
terraform/
├── modules/             # Reusable Terraform modules
│   ├── s3_and_cloudfront_static_website/
│   └── s3_and_cloudfront_website_redirect/
├── prod/                # Production infra config
└── dev/                 # Dev infra config
```

## Page Routing

- Prerendered (static): `/`, `/about/**`, `/blog/**`, `/projects/**`
- Dynamic (client-side): `/auth/**`, `/user/**`, `/storage/**`

## Blog Posts

Create in `content/blog/{slug}.md`:

```yaml
---
title: "Post Title"
description: "Meta description"
date: "2025-01-15"
image: "/assets/blog/image.jpg"
---
```

## Nuxt Conventions

- Composables in `composables/` and components in `components/` are **auto-imported** — no manual imports
- Use `useSeoMeta()` in `app.vue` for site-wide SEO
- API calls go through `useAuthAPI()`, `useProjectsAPI()`, etc. composables
- **Client-only auth state:** the ID token lives in `localStorage['id_token']` plus a module-scope `ref` in `useAuthController`, synced across tabs via a window `storage` listener (the browser's Web Storage API — unrelated to the Storage domain). Templates MUST NOT evaluate token-derived state directly (`hasIdToken()`, `canUseStorage()`) — gate it behind a `ref` flipped in `onMounted` (the `isClientReady` pattern in `layouts/default.vue`). Conditions that are false at prerender but true at hydration produce hydration-mismatch warnings on the prerendered routes.
- **`~/app/...` imports must be type-only.** Value imports through `~/app/...` break the build: root `tsconfig.json` maps `~` to the project root while the Nuxt build maps `~` to `app/`. Use relative imports or Nuxt auto-imports (`composables/`, `utils/`) for values.
- **Cypress specs are typechecked separately.** The root tsconfig only includes `app/**`, so `tsc`/`vue-tsc` never see `cypress/e2e/**`; `cypress/tsconfig.json` (extends root, `types: ["node", "cypress"]`) covers the specs and `cypress.config.ts`. Run `npx tsc --noEmit -p cypress/tsconfig.json` in verification. Editors pick the nearest tsconfig, so without that file the `cy` global errors out.

## Known Debt

- ID token persists in `localStorage` (XSS-stealable; the BFF/HttpOnly-cookie shape is the OWASP-recommended alternative). Accepted risk; revisit with the Identity service.
- Cypress waits out hydration races via `window.useNuxtApp().isHydrating`, an undocumented Nuxt internal. Works today; revisit if specs flake after a Nuxt upgrade.
- Cypress 16's headless environment never pumps animation frames (`requestAnimationFrame` fires 0 times), so Vue `<transition>` enter/leave can never complete and opacity-based visibility checks are meaningless. `responsive-nav-bar.cy.ts` therefore asserts the reactive state machine (menu button icon, menu DOM presence) and uses `Element.checkVisibility()` only for static layout. This also means CSS-animation behaviour is untested — visual regressions there need a manual check.
- Cypress 16's Electron browser is deprecated and its headless mode never completes CSS transitions; local runs use Chromium (`npm run cypress` passes `--browser chromium`), CI uses `browser: chrome`.

## Boundaries

- ✅ **Always:** Run `npm run generate` to verify static build before deploying. Use `<script setup lang="ts">` for all components. Co-locate composables in `composables/`.
- ⚠️ **Ask first:** Adding new dependencies, changing the page routing structure, modifying auth flow.
- 🚫 **Never:** Commit `.env` files. Hard-code API URLs (use `runtimeConfig.public`). Make direct fetch calls instead of using API composables.
