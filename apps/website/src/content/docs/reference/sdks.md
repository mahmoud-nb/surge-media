---
title: SDKs and components
description: '@surge-media/vue and @surge-media/client: responsive images, videos, audio and API access for Vue 3 and Nuxt, image integrations for Nuxt Image, Next.js and Astro, MIT-licensed. The REST API works with any language.'
---

SurgeMedia is API-first: everything the admin does with media, your code can do through the REST API v1. The official front-end packages reduce the most common integrations (responsive images, videos, audio, uploads, pickers) to a few lines of code.

## Packages

| Package | For | License | Status |
| --- | --- | --- | --- |
| `@surge-media/core` | Server: admin, REST API, delivery, processing | BUSL-1.1 | **Available** |
| `@surge-media/client` | Any JavaScript runtime: browser, Node.js, edge; image integrations for Nuxt Image, Next.js and Astro | MIT | **Available** (0.3) |
| `@surge-media/vue` | Vue 3.5+, including Nuxt | MIT | **Available** (0.3) |
| `@surge-media/nuxt` | Nuxt module (auto-imports, token route) | MIT | Later. Nuxt already works with `@surge-media/vue` |
| `@surge-media/react` | React, Next.js | MIT | Planned. `next/image` already works with the client's [loader](../image-components/#nextjs) |
| `@surge-media/svelte` | Svelte, SvelteKit | MIT | Planned |

The components that display, upload and pick media (gallery, browser, picker, form field) are available; editing (focal point, crop, poster, subtitles) will come in a later version. To get notified, watch releases on the [GitHub repository](https://github.com/mahmoud-nb/surge-media).

Already using `<NuxtImg>`, `next/image` or Astro's `<Image>`? Keep them: [Nuxt Image, Next.js and Astro](../image-components/) explains how to plug SurgeMedia into them.

To try each component on real media before installing anything, open the [playground](https://playground.usesurgemedia.com/en): props you can change live, the generated code for Vue and for plain JavaScript, recipes and an image URL builder.

## @surge-media/vue

### Install

```bash
npm install @surge-media/vue
```

`@surge-media/client` is installed with it. Vue 3.5 or later is required.

### Set up

Register the plugin once, with your instance URL, the project ID and a credential:

```ts
// main.ts
import { createSurgeMedia } from '@surge-media/vue'
import '@surge-media/vue/style.css' // optional theme

app.use(createSurgeMedia({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…',
  locale: 'en', // 'fr' by default; a ref follows your app's language
}))
```

| Credential | Use it for |
| --- | --- |
| No credential | Displaying `Media` objects your back end already fetched (public media, or private media with their signed URLs). |
| Publishable key (`publishableKey`) | Public sites: public media, listing when the project enables it. Restricted to the project's allowed origins. |
| Delegated tokens (`getToken`) | Signed-in users: private media, uploads, and later editing. Your back end issues short-lived tokens with its secret key; the client renews them before they expire. Include `project:read` in their scopes. |

**Never put a secret key or a personal token in a browser**: the client refuses them and the API rejects them (`SECRET_IN_BROWSER`).

### Components

```vue
<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmAudio, SmImage, SmPicture, SmVideo } from '@surge-media/vue'

defineProps<{ hero: Media; gallery: Media[]; trailer: Media; episode: Media }>()
</script>

<template>
  <!-- Fluid image: srcset with the real width of each file -->
  <SmImage :media="hero" sizes="(min-width: 960px) 50vw, 100vw" priority />

  <!-- Fixed size with a 16:9 crop around the focal point: 1x, 2x, 3x -->
  <SmImage
    v-for="item in gallery" :key="item.id"
    :media="item" :width="320" aspect="16/9"
  />

  <!-- AVIF, WebP and JPEG; a square crop on small screens -->
  <SmPicture
    :media="hero"
    :sources="[{ media: '(max-width: 640px)', aspect: 1 }]"
  />

  <!-- Native player: AV1, H.264 or original sources, poster, captions -->
  <SmVideo :media="trailer" />

  <!-- Native player with the cover and a synchronized transcript -->
  <SmAudio :media="episode" />
</template>
```

| Component | What it does |
| --- | --- |
| `SmImage` | `<img>` with a `srcset` by width (or by density with a fixed `width`), `width` / `height` always set (no layout shift), server crop around the focal point (`aspect`, `fit`), presets (`preset`, `presets`), `loading`, `fetchpriority` or `priority`, `objectFit` to fill a box. Alternative text from `alt` or the media; `decorative` for purely decorative images. |
| `SmPicture` | `<picture>` with one `<source>` per format enabled on the server (AVIF, WebP) and a JPEG fallback; art direction through `sources` (a crop per media query). |
| `SmVideo` | The browser's native player with the server's playback `sources`, a sized poster, text tracks, `lazy` loading. No autoplay: `ambient` loops a muted video with a pause button. While the server is preparing a video, it shows its status and a link to the original. Adaptive streaming (HLS) when the server produced one: native in Safari, iOS, Android, Chrome and Edge, hls.js loaded on demand elsewhere (`streaming`: `auto`, `native`, `hlsjs` or `off`). |
| `SmAudio` | The browser's native player with the server's sources and the cover beside it. Never autoplays or loops. Synchronized transcript below the player, built from the `captions` and `subtitles` tracks: each line is a button that moves playback to its start, the current line is highlighted, a choice of track when there are several, and a link to download the `.vtt` file. While the server converts a format browsers cannot play (AIFF, WMA…), it shows the processing status, then the player as soon as the AAC version is ready. Options: `transcript`, `cover`, `preload` (`metadata` by default), `watch`. |
| `SmMedia` | Picks `SmImage`, `SmVideo` or `SmAudio` from the media kind. |
| `SmThumbnail` | Square thumbnail cropped around the focal point; for a video or a sound, the poster or cover (otherwise an icon), a badge and the duration; processing badge. Options: `size`, `fluid` to fill the width of a grid, `fit` (`cover` by default, `contain` to show the whole image). |
| `SmGallery` | Even grid of thumbnails with a lightbox, from your media or a list read page by page (see [Gallery](#gallery)). |
| `SmLightbox` | Full-screen lightbox, one media item at a time: image fitted to the screen, video or audio. Buttons, arrow keys, swiping, Escape key. `SmGallery` already uses it. |
| `SmMediaBrowser` | Media browser: folders, search, filters, grid or list, and selection of one or several media items (see [Media browser](#media-browser)). |
| `SmMediaPicker` | Picker in a window or in the page (`inline`), with an upload tab if the token allows it (see [Picker and form field](#picker-and-form-field)). |
| `SmMediaField` | Form field: selected media, ordering, removal, and `SmMediaPicker` to add more. |
| `SmFolderBreadcrumb`, `SmFolderActions` | Path of the folder shown, and creating, renaming, moving and deleting folders. `SmMediaBrowser` already uses them. |
| `SmProcessingStatus` | Processing status of a video or a sound, with a progress bar and polite announcements for screen readers. |
| `SmUploader` | Uploads images, videos and audio with delegated tokens: native file input, drag and drop, paste, checks before sending, progress, cancel, retry, poster capture (see [Upload files](#upload-files)). |

The components follow the project's transformation policy: with **presets only**, they build their `srcset` from presets; with **signed only**, from presets too, unless the media is private (its URLs are already signed). If a derivative fails to load, the image falls back to the original file, then to its alternative text.

### Gallery

Since version 0.5.0, `SmGallery` shows a grid of thumbnails that open in a lightbox:

```vue
<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmGallery } from '@surge-media/vue'

defineProps<{ photos: Media[] }>()
</script>

<template>
  <!-- Media read by your server: in the HTML, with no key -->
  <SmGallery :media="photos" label="Project photos" captions />

  <!-- Or a list read by the browser, page by page -->
  <SmGallery :query="{ kind: 'image', tags: ['portfolio'] }" :page-size="12" />
</template>
```

- **`media`** (recommended): media read by your server. The page arrives complete, with no key in it and no public listing to turn on.
- **`query`**: the filters of a list read in the browser (`kind`, `folder`, `tags`, `sort`…), with a “Show more media” button and `pageSize` media per page. With a publishable key, the project's public listing must be on; a delegated token brings its own permissions.
- `size` is the minimum width of a column (240 px by default): columns grow to fill the row. `fit="contain"` shows whole images, `captions` writes the title under each thumbnail, `label` names the list for screen readers.
- `:lightbox="false"` opens nothing: listen to `@open="(media, index) => …"` to open a page of your own.
- The `empty` slot replaces the text shown when there is no media.

The lightbox loads one media item at a time and prepares the neighboring images, unless the visitor is saving data. The arrow keys move from one item to the next, except inside a player, where they move playback. When it closes, focus returns to the thumbnail of the last item viewed. You can also use it on its own:

```vue
<SmLightbox v-model:open="open" v-model:index="index" :media="photos" />
```

For a grid of your own, `useMediaList({ query, pageSize })` gives the same reactive list: `items`, `total`, `hasMore`, `loadMore()`, `setFilters()`, `error` and `retry()`. A complete example with server rendering is in [`apps/examples/nuxt`](https://github.com/mahmoud-nb/surge-media/tree/main/apps/examples/nuxt).

### Media browser

Since version 0.5.0, `SmMediaBrowser` lets people browse the media of a project and pick some:

```vue
<script setup lang="ts">
import { SmMediaBrowser } from '@surge-media/vue'
import { ref } from 'vue'

// Selected ids, in selection order
const selected = ref<string[]>([])
</script>

<template>
  <SmMediaBrowser v-model="selected" selection="multiple" :max="5" preview />
</template>
```

- **`selection`** is `none` (default), `single` (`v-model` is an id or `null`) or `multiple` (a list of ids). With `max`, one item too many is refused, with the reason. The `change` event gives the selected media.
- **`query`** imposes filters that users can only narrow; `query.folder` is the starting folder. `v-model:filters` gives the user's own filters, which you can keep in the page address, for example.
- **`controls`** picks the controls to show among `search`, `kind`, `visibility`, `tags`, `sort` and `layout`. The search covers the folder shown and its subfolders; the other filters, only the folder shown.
- `preview` adds an “Enlarge” button. `folderActions` adds folder management, if the token has the `media:write` scope. Deleting a folder moves its content to the parent folder: no media are deleted.
- `:selection-bar="false"` removes the selection bar, if your page already shows the selection. `add(media)`, on the component ref, puts a media item you just uploaded at the top of the list and selects it.
- The `item`, `toolbar` and `empty` slots replace the content of a media item, add to the top bar and replace the message of an empty list.

The component only shows what the credential allows: with a publishable key, the project's public listing, without folders; with a delegated token, folders and private media too.

:::caution[Limit the token, not only the display]
`query.folder` only changes what is shown. A `media:read` token reads every media item of the project, private ones included. If each customer of your application has a folder, issue the token with `folderId`: the server then limits it to that folder and its subfolders.
:::

Picking is not viewing: media browsed here do not count in the view statistics. For an interface of your own, `useFolders()` gives the folder tree and its actions, and `useMediaSelection({ multiple, max, ids })` the selection.

### Picker and form field

Since version 0.5.0, `SmMediaPicker` opens the media browser in a window, and `SmMediaField` turns it into a form field:

```vue
<!-- Field: ids in v-model, and hidden "photos" inputs for an HTML form -->
<SmMediaField v-model="photos" name="photos" label="Photos" multiple :max="5" />

<!-- Window opened by your own button -->
<SmMediaPicker v-model="cover" v-model:open="open" :accept="['image']" />
```

- Both share `multiple`, `max`, `accept` (kinds), `query`, `upload`, `controls`, `folders`, `folderActions` and `preview`. `v-model` is an id or `null`, or the list of ids with `multiple`.
- For a single media item, one click picks it and closes the window. For several, nothing changes before “Add” or “Confirm”, and Cancel or the Escape key keep the previous selection. The picker's `select` event and the field's `change` event give the selected media.
- The “Upload” tab needs the `media:upload` scope. Files go to the folder shown, then join the selection; the `upload` slot replaces the upload form. Closing during an upload warns first.
- `SmMediaField` adds `label` (required), `help`, `error`, `required`, `disabled`, `name` and the `focus()` method. Validation is up to your application. A deleted media item stays in the value, flagged, until the user removes it.

The [Choosing and displaying media](../../guides/choosing-media/) guide covers the form, displaying the selection and setting up one folder per customer.

### Loading placeholders

Since SurgeMedia 0.3.0, each image comes with a placeholder computed by the server: its average color and a [ThumbHash](https://evanw.github.io/thumbhash/), a blurred preview of about 30 characters. The components show it as a background while the file loads, then remove it as soon as the image is displayed.

```vue
<!-- Average color (default): about 30 bytes of HTML -->
<SmImage :media="hero" sizes="100vw" />

<!-- Blurred preview: 4 to 6 KiB of HTML per image -->
<SmImage :media="hero" sizes="100vw" placeholder="thumbhash" />
```

- `placeholder` is `color` (default), `thumbhash` or `none`, on `SmImage`, `SmPicture`, `SmThumbnail`, `SmAudio` (cover) and `SmVideo` (poster, until playback starts). Set it for the whole application with `createSurgeMedia({ defaults: { placeholder: 'thumbhash' } })`.
- A transparent image never gets a color, and the background never shows behind the alternative text of an image that failed to load.
- The background is set during server rendering, so it is there from the first paint, and removed once the image has loaded, including an image loaded before hydration.
- Media uploaded before 0.3.0 get their placeholder in the background after the update; until then, the API returns `placeholder: null` and nothing is shown.

### Views and playbacks

Since SurgeMedia 0.4.0, the components can tell the server which media were actually seen, which requests alone cannot do (a CDN answers most of them). The option is off by default:

```ts
app.use(createSurgeMedia({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…',
  analytics: true, // or { sampleRate: 0.25, views: true, playback: true, respectPrivacySignals: true }
}))
```

- A **view** is counted when `SmImage`, `SmPicture`, `SmThumbnail`, `SmVideo` or `SmAudio` stays at least half visible for 1 second, once per element and page. For videos and sounds, the components also send the first **playback**, the 25%, 50% and 75% marks, the end, the **time played** and playback errors (an `ambient` video sends views only).
- Events leave in batches every 10 seconds, when the page goes to the background and when it closes (`sendBeacon`), to `POST /api/v1/projects/{projectId}/events`, with the plugin's publishable key or delegated token. Your site's origin must be allowed in the project.
- Nothing is sent until the project confirms it accepts the signal (`componentSignal`): the administrator can refuse it for the installation or for each project. Nothing is measured when the browser sends Global Privacy Control (`respectPrivacySignals: false` to ignore it).
- No cookie and no browser storage: the queue lives in memory. `sampleRate` (0.01 to 1) measures only part of the pages; the server scales the counters up.
- Views and playbacks appear in the project [statistics](../../guides/statistics/) of the administration and in the API (`…/stats`, `sort=views` or `plays`).

`useMedia(id)` loads a media item in the browser, refreshes the signed URLs of a private one before they expire, and follows the processing of a video or a sound until it is ready.

### Upload files

`SmUploader` sends images, videos and audio to the project with **delegated tokens** that include the `media:upload` scope (see below):

```vue
<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmUploader } from '@surge-media/vue'

function onUploaded(media: Media) {
  // Store media.id with your content
}
</script>

<template>
  <SmUploader :kinds="['image']" details @uploaded="onUploaded" />
</template>
```

- **Checked before sending**: accepted types, maximum size per type and uploads left come from the token (`GET /me`); a refused file is explained at once, such as “This file is too large. Maximum size: 25 MB.” The server still checks the contents.
- **Queue**: two uploads at a time, progress per file, cancel, retry; automatic retry after a `429`, a `503` or a network error, 3 times at most.
- **Videos**: a poster frame is captured in the browser during the upload, then attached to the video. A sound needs no capture: the server uses the cover embedded in the file.
- **`details`**: the title and alternative text are entered before the upload, because an upload token cannot edit a media item afterwards. Without it, files leave as soon as they are chosen.
- `visibility`, `chooseVisibility` and `folderId` set where files go, unless the token enforces them; `capture` (`user` or `environment`) opens the camera on phones. Events: `uploaded`, `error`, `done`.
- Accessible: a native file input with a visible button (drag and drop and paste only add to it), constraints linked to the input, one announcement per finished file.

Your back end issues the tokens with the project's **secret key**, through the server entry of the client. Add `@surge-media/client` to your dependencies, with the same version as `@surge-media/vue`:

```ts
// server.ts — Node.js with Express
import express from 'express'
import {
  createDelegatedToken,
  UPLOAD_SCOPES,
} from '@surge-media/client/server'

const app = express()

app.post('/api/surge-media/token', async (req, res) => {
  const user = req.user // your own authentication
  if (!user) return res.sendStatus(401)
  res.json(await createDelegatedToken({
    baseUrl: process.env.SURGE_MEDIA_URL!,
    projectId: process.env.SURGE_MEDIA_PROJECT!,
    secretKey: process.env.SURGE_MEDIA_SECRET_KEY!,
    scopes: UPLOAD_SCOPES, // project:read, media:read, media:upload
    subject: String(user.id),
    origin: 'https://www.example.com',
    // One folder per customer: folderId limits reads and uploads to that folder
    // folderId: user.mediaFolderId,
    // Optional: types, visibility, folderId
    upload: { maxFiles: 10, maxSize: 50 * 1024 * 1024 },
  }))
})
```

The plugin then gets its tokens from this route: `getToken: () => fetch('/api/surge-media/token', { method: 'POST' }).then(r => r.json())`. With `media:read`, a token reads every media item of the project, private ones included: if your customers must not see each other's files, [limit it to a folder](../../guides/security/#limit-a-token-to-a-folder). `@surge-media/client/server` refuses to run in a browser; the main entry never imports it. `maxFiles` counts per token: a renewed token starts again from zero, so keep any per-user quota in your application.

From another language, call the API directly:

```bash
curl -X POST \
  "https://media.example.com/api/v1/projects/cm…/delegated-tokens" \
  -H "Authorization: Bearer $SURGE_MEDIA_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"scopes":["project:read","media:read","media:upload"]}'
```

### Theme and languages

- `@surge-media/vue/style.css`, the client's theme (`@surge-media/client/style.css`) reused as is, is optional: without it, sizes, aspect ratios and screen reader texts stay correct. It defines `--sm-*` tokens (`--sm-color-primary`, `--sm-color-surface`, `--sm-radius`…) for light and dark modes. Dark mode follows the system preference unless an ancestor has `.light` or `[data-theme="light"]`, and always applies when an ancestor has `.dark` or `[data-theme="dark"]`. Everything lives in the `surge-media` CSS layer, so your styles always win. With Tailwind CSS 4, [declare the order of the layers](../../guides/choosing-media/#theme-and-tailwind-css), otherwise its reset wins too.
- French (default) and English are built in. Pass `locale` (a string or a ref) and override or add texts with `messages: { en: { video: { download: 'Download' } } }`.
- The components target WCAG 2.2 AA: native elements, keyboard access, no autoplay, contrast checked in both themes.

## @surge-media/client

This is the framework-free layer the components are built on. Use it directly in plain JavaScript, on a server or in another framework:

```ts
import {
  createSurgeClient,
  srcsetAttribute,
  widthCandidates,
} from '@surge-media/client'

const client = createSurgeClient({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…',
})

const { items } = await client.media.list({ kind: 'image', limit: 12 })
// Filter by tag slugs: at least one by default, or all of them with tagMatch: 'all'
const heroes = await client.media.list({ tags: ['hero', 'summer'], tagMatch: 'all' })
// Transformation policy, enabled formats, maximum size
const project = await client.project()

const srcset = srcsetAttribute(widthCandidates(items[0], {
  widths: [480, 960, 1440],
  format: 'avif',
  maxDimension: project.transformMaxDimension,
}))
```

It handles ETag revalidation, delegated token renewal and translated errors (`SurgeApiError`), and builds canonical transformation URLs in the exact form the server expects, which avoids a redirect. `imageSourceSet()` computes all the attributes of an image (`src`, `srcset`, `sizes`, `width`, `height`) from the project's policy, and `imageSource()` derives them from a component's props and the project settings: it is the heart of every image component.

With `createSurgeClient({ …, analytics: true })`, `client.analytics` measures [views and playbacks](#views-and-playbacks) for your own elements: `observeView(element, mediaId)`, `trackPlayback(videoOrAudio, mediaId)` and `record(event)` each return a function that stops the measure, and `flush()` sends the queue at once.

For uploads, `client.media.upload()` sends a file (with progress in browsers), `client.uploadRules()` reads the rules of the token, `checkFile()` and `acceptAttribute()` apply them, and `createUploadQueue()` is the framework-free queue behind `SmUploader`. On your server, `@surge-media/client/server` issues delegated tokens and verifies [webhooks](../../guides/webhooks/) (`verifyWebhook()`).

To write your own media library or picker (since version 0.5.0):

- `client.folders` lists, creates, renames, moves and deletes folders; `buildFolderTree()`, `folderPath()` and `folderMoveTargets()` derive the tree, the breadcrumb and the possible moves from the list.
- `createMediaList()` handles a paginated list: filters imposed by your application and filters chosen by the user, search sent when typing stops, next page, error to retry, a media item added or removed without reading everything again.
- `createMediaSelection()` keeps the chosen media in order, up to a maximum. It never drops an id by itself: a deleted media item is reported as `missing`.

Both publish their state with `subscribe()`. While a subscriber listens, they read signed URLs again before they expire and follow the preparation of videos and sounds. `media.list({ kind: ['image', 'video'] })` asks for several kinds at once; a server older than 0.5.0 answers `400`.

The component logic lives in the client too, shared by every library: the project's display settings (`displaySettings()`), alternative text and image fallback (`resolveAltText()`, `nextImageStage()`), the `<source>` tags of a `<picture>` (`pictureSources()`), poster, messages and retries of a video (`videoPoster()`, `heldVideoDelay()`), the sources, cover and transcript of a sound (`audioSources()`, `audioCoverSource()`, `bindTranscript()`), processing status, upload display, French and English texts (`createTranslate()`), icons (`ICONS`) and inline styles (`cssText()` for frameworks that take text styles). So does the theme: `@surge-media/client/style.css` (`sm-*` classes, `--sm-*` tokens). `@surge-media/vue` only adds rendering and reactivity.

The client also plugs SurgeMedia into the image components of [Nuxt Image, Next.js and Astro](../image-components/), and decodes loading placeholders (`placeholderColor()`, `placeholderDataUrl()`, `placeholderStyle()`).

No package for your framework yet (Angular, SolidJS, Qwik…)? [Build a framework integration](../framework-integration/) on top of the client and its theme, the way the official packages are built.

## Any language

The API is described by an **OpenAPI 3.1** document served by your instance at `/api/v1/openapi.json` (`?lang=en` or `fr`). Generate a typed client with the tool of your choice. For example, in TypeScript:

```bash
npx openapi-typescript https://media.example.com/api/v1/openapi.json \
  -o surge-media.d.ts
```

Image URLs need no SDK at all: replace `{transform}` and `{format}` in a media item's `urlTemplate` (see [Image transformations](../image-transformations/)).

## Nuxt

If your Nuxt project already uses `<NuxtImg>` from Nuxt Image, you can also keep it with the [SurgeMedia provider](../image-components/#nuxt-image), for images only.

`@surge-media/vue` works in Nuxt (with Vue 3.5 or later) and its server-side rendering: a Nuxt plugin runs once per request on the server, which is exactly what the library needs (delegated tokens belong to one visitor). A dedicated `@surge-media/nuxt` module may come later; nothing below will need to change.

### 1. Install and configure

```bash
npm install @surge-media/vue
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  css: ['@surge-media/vue/style.css'], // optional theme
  runtimeConfig: {
    SurgeMedia: {
      // NUXT_SURGE_MEDIA_SECRET_KEY — server only (step 3)
      secretKey: '',
    },
    public: {
      SurgeMedia: {
        baseUrl: '', // NUXT_PUBLIC_SURGE_MEDIA_BASE_URL
        projectId: '', // NUXT_PUBLIC_SURGE_MEDIA_PROJECT_ID
        publishableKey: '', // NUXT_PUBLIC_SURGE_MEDIA_PUBLISHABLE_KEY
      },
    },
  },
})
```

Set these variables (`NUXT_PUBLIC_SURGE_MEDIA_BASE_URL`: your instance address, such as `https://media.example.com`), then add your site's origin (`https://www.example.com`) to the project's allowed origins in the SurgeMedia admin.

### 2. Create `plugins/surge-media.ts`

```ts
// plugins/surge-media.ts
import {
  createSurgeMedia,
  SmAudio,
  SmGallery,
  SmImage,
  SmMedia,
  SmMediaBrowser,
  SmPicture,
  SmThumbnail,
  SmUploader,
  SmVideo,
} from '@surge-media/vue'

export default defineNuxtPlugin((nuxtApp) => {
  const { SurgeMedia } = useRuntimeConfig().public

  nuxtApp.vueApp.use(createSurgeMedia({
    baseUrl: SurgeMedia.baseUrl,
    projectId: SurgeMedia.projectId,
    publishableKey: SurgeMedia.publishableKey,
    // With @nuxtjs/i18n: locale: nuxtApp.$i18n.locale
    locale: 'en',
    // Presets-only or signed policy, or restricted formats? Say so here:
    // the server render then builds the right URLs from the start.
    // defaults: { policy: 'presets', formats: ['webp', 'jpg'] },
  }))

  // Available in every page and component, without imports.
  const components = {
    SmImage, SmPicture, SmVideo, SmAudio, SmMedia, SmThumbnail,
    SmGallery, SmMediaBrowser, SmUploader,
  }
  for (const [name, component] of Object.entries(components)) {
    nuxtApp.vueApp.component(name, component)
  }
})
```

Then use the components anywhere, with media fetched on the server so the page is rendered complete:

```vue
<!-- pages/index.vue -->
<script setup lang="ts">
const config = useRuntimeConfig().public.SurgeMedia
const { data: hero } = await useFetch(
  `${config.baseUrl}/api/v1/projects/${config.projectId}/media/cm…`,
  { headers: { Authorization: `Bearer ${config.publishableKey}` } },
)
</script>

<template>
  <SmImage v-if="hero" :media="hero" sizes="100vw" priority />
</template>
```

### 3. Private media and uploads: delegated tokens (optional)

To show private media to signed-in visitors or let them upload files, let your Nuxt server issue delegated tokens with the project's **secret key**, which never leaves the server. Add `@surge-media/client` (same version as `@surge-media/vue`) for its server entry:

```ts
// server/api/surge-media/token.post.ts
import {
  createDelegatedToken,
  UPLOAD_SCOPES,
} from '@surge-media/client/server'

export default defineEventHandler(async (event) => {
  // Your own authentication: only signed-in visitors get a token
  // (requireUserSession comes from nuxt-auth-utils, for example).
  const { user } = await requireUserSession(event)
  const config = useRuntimeConfig(event)
  const { baseUrl, projectId } = config.public.SurgeMedia

  // Returns { token, expiresAt, scopes }, accepted as is by the plugin.
  return createDelegatedToken({
    baseUrl,
    projectId,
    secretKey: config.SurgeMedia.secretKey,
    // DISPLAY_SCOPES to show private media without uploads
    scopes: UPLOAD_SCOPES,
    subject: String(user.id),
  })
})
```

In the plugin, replace `publishableKey` with `getToken`:

```ts
// plugins/surge-media.ts
// Forwards the visitor's cookies during server rendering
const requestFetch = useRequestFetch()

nuxtApp.vueApp.use(createSurgeMedia({
  baseUrl: SurgeMedia.baseUrl,
  projectId: SurgeMedia.projectId,
  getToken: () =>
    requestFetch('/api/surge-media/token', { method: 'POST' }),
}))
```

The client asks for a token on first use and renews it before it expires. Because the plugin runs for each request, two visitors never share a token.

## Related

- [Playground](https://playground.usesurgemedia.com/en)
- [Nuxt Image, Next.js and Astro](../image-components/)
- [Architecture & APIs](../../guides/architecture/)
- [Security & access control](../../guides/security/)
- [Image transformations](../image-transformations/)
- [Build a framework integration](../framework-integration/)
