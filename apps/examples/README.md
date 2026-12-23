# Framework integration examples

Private example apps for the framework integrations of `@surge-media/client`
(`@surge-media/client/nuxt-image`, `@surge-media/client/next`, `@surge-media/client/astro`) and for the Vue
components in Nuxt (`@surge-media/vue`). They are used to check server rendering, hydration and the generated URLs
against a local SurgeMedia core. They are never published.

| App | Framework | Port |
| --- | --- | --- |
| `nuxt` | Nuxt 4 + Nuxt Image 2 | 3101 |
| `next` | Next.js 16 (App Router) | 3102 |
| `astro` | Astro 7 (static build) | 3103 |

## Run

1. Start the core (`pnpm dev` at the repository root) and build the libraries (`pnpm packages:build`).
2. In each app, copy `.env.example` to `.env.local` and fill in the test project: the same `SURGE_*` values as the
   playground (`apps/playground/.env.local`). The project must have public listing on and at least one public
   image. Media are read on the server: no origin needs to be added to the project.
3. `pnpm --filter @surge-media/example-nuxt dev` (or `example-next`, `example-astro`).

Each app shows the same cases: a responsive image (`sizes`), a fixed size with densities, a crop on the focal point,
a multi-format `<picture>` where the framework has one, and a detail page reached by client-side navigation. The Nuxt
app also has a `/gallery` page: `SmGallery` rendered by the server, with no API key in the page.

CI builds all three apps against the built libraries without a core (job "Exemples (build)"): with no
`SURGE_PROJECT_ID` they render no media, so the build only checks that the pages compile (and, for Next.js, that
they type-check). Run `pnpm build` at the repository root before a libraries release to check the same locally.

Requested widths are rounded up to the client ladder (320 to 2560 px), so every framework requests the same
derivatives as `SmImage`.
