# @surge-media/client

[![CI](https://github.com/mahmoud-nb/surge-media/actions/workflows/ci.yml/badge.svg)](https://github.com/mahmoud-nb/surge-media/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/mahmoud-nb/surge-media/blob/main/packages/client/LICENSE)
[![Types included](https://img.shields.io/badge/types-included-3178c6?logo=typescript&logoColor=white)](https://github.com/mahmoud-nb/surge-media/tree/main/packages/client)
[![Tested with Vitest](https://img.shields.io/badge/tested_with-Vitest-6e9f18?logo=vitest&logoColor=white)](https://github.com/mahmoud-nb/surge-media/actions/workflows/ci.yml)
[![Runtimes: browser, Node.js, edge](https://img.shields.io/badge/runtimes-browser%20%C2%B7%20Node.js%20%C2%B7%20edge-555)](https://github.com/mahmoud-nb/surge-media/tree/main/packages/client)

Framework-free TypeScript client for [SurgeMedia](https://github.com/mahmoud-nb/surge-media), the self-hosted media
platform: read the API v1 from a browser, Node.js or an edge runtime, build responsive image, video and audio URLs,
and upload files.

- **Credentials**: a publishable key (`sm_pk_…`, public media) or delegated tokens (`sm_dt_…`) issued by your
  back end, renewed automatically before they expire. Secret keys never belong in a browser.
- **Reads**: ETag revalidation (`304`) and translated errors (`SurgeApiError`, French and English messages).
- **URLs**: canonical transformations (no redirect), `srcset` with the real size of each derivative, `<picture>`
  formats enabled on the server, focal point, video sources, posters and text tracks.
- **Uploads**: the token's rules (`uploadRules()`: accepted types, maximum sizes, uploads left), checks before
  sending (`checkFile()`, `acceptAttribute()`), `media.upload()` with progress in browsers, and `createUploadQueue()`,
  a framework-free queue (concurrency, cancel, retry, poster captured from the video during the upload).
- **Browse and select** (several kinds at once, and tokens limited to a folder, need SurgeMedia 0.5.0 or later):
  `client.folders` and folder tree helpers (`buildFolderTree()`, `folderPath()`, `folderMoveTargets()`),
  `createMediaList()` (paginated list with imposed and user filters, debounced search, retry) and
  `createMediaSelection()` (ordered selection with a maximum, never drops an id by itself) and `createFolderList()`
  (folder tree with create, rename, move and remove). All three are framework-free stores: `state` and `subscribe()`.
- **Server entry** `@surge-media/client/server`: `createDelegatedToken()` issues delegated tokens with your secret
  key (`DISPLAY_SCOPES`, `UPLOAD_SCOPES`), and `verifyWebhook()` checks the signature of a webhook and returns the
  typed event (SurgeMedia 0.3.0 or later). It refuses to run in a browser and the main entry never imports it.
- **Framework integrations**: keep the image component of your framework. `@surge-media/client/nuxt-image` (Nuxt
  Image 2 provider), `@surge-media/client/next` (`next/image` loader) and `@surge-media/client/astro` (Astro image
  service) turn its parameters into SurgeMedia derivative URLs, with widths rounded up to the same ladder as the
  components (320 to 2560 px). They import nothing from their framework.
- **Component logic** shared by every component library (Vue today, React and Svelte next, or your own): French
  (default) and English strings (`createTranslate()`), icon paths (`ICONS`), image attributes and inline styles
  (`imageSource()`, `pictureSources()`, `thumbnailSource()`, `imageStyle()`), alternative text and fallback steps,
  video poster and retry after a `503`, audio sources, cover, message while the
  server converts a file (`audioPlayable()`, `audioMessageKey()`) and synchronized transcript (`bindTranscript()`),
  processing status, upload help and actions. Inline styles are camelCase
  objects (Vue and React) or text with `cssText()`.
- **Views and playbacks** (SurgeMedia 0.4.0 or later, off by default): with `analytics: true`, `client.analytics`
  measures when an element is seen (`observeView()`, half visible for 1 s) and how a video or a sound is played
  (`trackPlayback()`: first playback, 25%, 50% and 75% marks, end, time played, errors), then sends batches to the
  server with `sendBeacon`. Nothing leaves until the project accepts the signal; no cookie, no browser storage, and
  nothing measured when the browser sends Global Privacy Control.
- **Optional theme** `@surge-media/client/style.css`: `--sm-*` tokens (light and dark, WCAG 2.2 AA contrast) and the
  styles of the stable `sm-*` classes, in a CSS layer your own styles always override. With Tailwind CSS 4, declare
  `@layer theme, base, surge-media, components, utilities;` before importing Tailwind, and load the theme after it.
- No runtime dependency, ESM only, tree-shakable.

```sh
npm install @surge-media/client
```

```ts
import { createSurgeClient, srcsetAttribute, widthCandidates } from '@surge-media/client'

const client = createSurgeClient({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…',
  // or: getToken: () => fetch('/api/surge-token', { method: 'POST' }).then(response => response.json()),
})

const media = await client.media.get('cm…')
const { transformFormats, transformMaxDimension } = await client.project()
const srcset = srcsetAttribute(widthCandidates(media, { widths: [480, 960, 1440], format: 'avif', maxDimension: transformMaxDimension }))
```

```ts
// On your server only
import { createDelegatedToken, UPLOAD_SCOPES } from '@surge-media/client/server'

const token = await createDelegatedToken({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  secretKey: process.env.SURGE_MEDIA_SECRET_KEY,
  scopes: UPLOAD_SCOPES,
  subject: String(user.id),
  // One folder per customer: without it, a `media:read` token reads the whole project, private media included
  folderId: user.mediaFolderId,
  upload: { maxFiles: 10, maxSize: 50 * 1024 * 1024 },
})
```

## Verify a webhook

SurgeMedia 0.3.0 or later can notify your server when the media of a project change (project › **Webhooks** in the
administration). `verifyWebhook()` checks the `webhook-id`, `webhook-timestamp` and `webhook-signature` headers
([Standard Webhooks](https://www.standardwebhooks.com/)) with WebCrypto, so it runs on Node.js 18+, Bun, Deno and edge
runtimes. Pass the **raw** body, never an object parsed then serialized again.

```ts
import { verifyWebhook, WebhookVerificationError } from '@surge-media/client/server'

export async function POST(request: Request) {
  try {
    const event = await verifyWebhook({
      body: await request.text(),
      headers: request.headers,
      secret: process.env.SURGE_MEDIA_WEBHOOK_SECRET!,
    })
    if (event.type === 'media.processing.completed') await markVideoReady(event.data.media.id)
    return new Response(null, { status: 204 })
  }
  catch (error) {
    if (error instanceof WebhookVerificationError) return new Response(error.code, { status: 400 })
    throw error
  }
}
```

- Error codes: `missing-headers`, `timestamp` (more than 5 minutes off; `tolerance` in seconds), `signature`,
  `payload`. A missing or malformed secret throws a `TypeError`.
- With Express, read the body with `express.raw({ type: 'application/json' })` and pass `req.body` and
  `req.headers`.
- Messages arrive at least once and in no guaranteed order: ignore a `webhook-id` you already handled. An endpoint
  subscribed to all events also receives types added later: ignore an unknown `type`.
- The event types (`SurgeWebhookEvent` and one type per event) are also exported by the main entry.

## Framework integrations

Pass the media `urlTemplate` (or its `url`) as the image source; `surgeImage(media)` gives `src`, `width`, `height`
and `alt` from an API media. Free transformations need the project policy `OPEN` (the default); private media need
the signed `urlTemplate`, read on the server.

```ts
// nuxt.config.ts (Nuxt Image 2)
export default defineNuxtConfig({
  modules: ['@nuxt/image'],
  image: {
    provider: 'surgeMedia',
    providers: { surgeMedia: { provider: '@surge-media/client/nuxt-image', options: { baseURL: 'https://media.example.com' } } },
  },
})
```

```ts
// image-loader.ts (Next.js: images: { loader: 'custom', loaderFile: './image-loader.ts' })
'use client'
import { createSurgeLoader } from '@surge-media/client/next'
export default createSurgeLoader()
```

```js
// astro.config.mjs (Astro 5 or later)
export default defineConfig({
  image: { service: { entrypoint: '@surge-media/client/astro', config: {} } },
})
```

Loading placeholders (SurgeMedia 0.3.0 or later): `placeholderDataUrl(media)` decodes the media ThumbHash into a small
PNG `data:` URL, for `placeholder` / `blurDataURL` of Next.js `<Image>` or `placeholder` of Nuxt Image's
`<NuxtImg>`; `placeholderColor(media)` gives its average color (`null` for a transparent image). With Astro,
`surgeImage(media, { placeholder: 'color' })` adds a `style` with the background. All three subpaths export them.

```tsx
import { placeholderDataUrl, surgeImage } from '@surge-media/client/next'

const blur = placeholderDataUrl(media)
<Image {...surgeImage(media)} placeholder={blur ?? 'empty'} />
```

Vue components built on this client: [`@surge-media/vue`](https://www.npmjs.com/package/@surge-media/vue) (its
`style.css` is this theme).
Changes: [CHANGELOG](https://github.com/mahmoud-nb/surge-media/blob/main/packages/CHANGELOG.md).

## License

[MIT](./LICENSE). The SurgeMedia server (`@surge-media/core`) is distributed under its own license (BUSL-1.1).
