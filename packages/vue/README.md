# @surge-media/vue

[![CI](https://github.com/mahmoud-nb/surge-media/actions/workflows/ci.yml/badge.svg)](https://github.com/mahmoud-nb/surge-media/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/mahmoud-nb/surge-media/blob/main/packages/vue/LICENSE)
[![Types included](https://img.shields.io/badge/types-included-3178c6?logo=typescript&logoColor=white)](https://github.com/mahmoud-nb/surge-media/tree/main/packages/vue)
[![Vue 3.5+](https://img.shields.io/badge/Vue-3.5%2B-42b883?logo=vuedotjs&logoColor=white)](https://vuejs.org)
[![Tested with Vitest](https://img.shields.io/badge/tested_with-Vitest-6e9f18?logo=vitest&logoColor=white)](https://github.com/mahmoud-nb/surge-media/actions/workflows/ci.yml)
[![WCAG 2.2 AA](https://img.shields.io/badge/WCAG_2.2-AA-005a9c)](https://www.w3.org/TR/WCAG22/)

Vue 3 components for [SurgeMedia](https://github.com/mahmoud-nb/surge-media), the self-hosted media platform.

- **`SmImage`** and **`SmPicture`**: responsive images (`srcset` with real widths or densities, AVIF / WebP with a
  fallback), server-side crop around the focal point, presets when the project only allows presets, fallback to the
  original file, then to the alternative text.
- **`SmVideo`**: the browser's native player with the server's playback sources (AV1, H.264, original), poster and
  captions, no autoplay (an `ambient` mode loops a muted video with a pause button), processing status while the
  server prepares the video.
- **`SmAudio`**: the browser's native player with the server's sources and the cover, never autoplays, and a
  synchronized transcript built from the sound's text tracks (current line highlighted, click a line to move playback
  to it, choice of track, `.vtt` download). While the server converts a format browsers cannot play (AIFF, WMA…,
  SurgeMedia 0.5.0 or later), it shows the processing status, then the player as soon as the AAC version is ready.
- **`SmGallery`** and **`SmLightbox`**: even grid of thumbnails and full-screen lightbox (images, videos and audio, one at a
  time) with buttons, arrow keys and swiping, focus returned to the last item viewed. Give it media read by your server
  (`media`: server-rendered, no key in the page) or let it read a list page by page (`query`); `useMediaList()` for your
  own grid.
- **`SmMediaBrowser`** (SurgeMedia 0.5.0 or later): folders, search, filters, grid or list, and selection of one or several
  media items (`v-model`: ids), with a publishable key or a delegated token. It only shows what the credential allows: to
  limit a user to a folder, issue the token with `folderId`. `SmFolderBreadcrumb`, `SmFolderActions`, `useFolders()` and
  `useMediaSelection()` for your own interface.
- **`SmMediaPicker`** and **`SmMediaField`** (SurgeMedia 0.5.0 or later): the media browser in a window (or in the page with
  `inline`), with an upload tab when the token has `media:upload`, and a form field with the selected media, ordering,
  removal and hidden inputs (`name`). The value is an id, or a list of ids with `multiple`. Guide: [Choosing and displaying
  media](https://mahmoud-nb.github.io/surge-media/guides/choosing-media/).
- **`SmUploader`**: uploads images, videos and audio with delegated tokens (`media:upload`). Native file input, drag and drop, paste, checks
  against the token's rules before sending, progress, cancel, retry, poster captured from videos, title and
  alternative text entered before the upload (`details`); `useUploadQueue()` and `useUploadRules()` for your own UI.
- **`SmMedia`**, **`SmThumbnail`**, **`SmProcessingStatus`**, `useMedia()`.
- **Views and playbacks** (SurgeMedia 0.4.0 or later): `createSurgeMedia({ …, analytics: true })` makes the image,
  thumbnail, video and audio components report views and playbacks to the server statistics, with no cookie
  (`useViewSignal()` and `usePlaybackSignal()` for your own components).
- Server-side rendering, French (default) and English strings, WCAG 2.2 AA, optional theme (`--sm-*` tokens, light
  and dark) in a CSS layer your styles always override.
- Built on [`@surge-media/client`](https://www.npmjs.com/package/@surge-media/client), which holds the
  framework-free logic (strings, URLs, inline styles, states) and the theme: the same base for your own components.

Requires Vue 3.5 or later.

```sh
npm install @surge-media/vue
```

```ts
import { createSurgeMedia } from '@surge-media/vue'
import '@surge-media/vue/style.css' // optional theme

app.use(createSurgeMedia({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…', // or getToken: () => … (delegated tokens issued by your back end)
  locale: 'en',
}))
```

```vue
<SmImage :media="media" sizes="(min-width: 960px) 50vw, 100vw" />
<SmPicture :media="media" :sources="[{ media: '(max-width: 640px)', aspect: 1 }]" />
<SmVideo :media="video" />
<SmAudio :media="episode" />
<SmGallery :media="photos" label="Project photos" />
<SmMediaBrowser v-model="selected" selection="multiple" :max="5" />
<SmMediaField v-model="photos" name="photos" label="Photos" multiple :max="5" />
<SmUploader :kinds="['image']" details @uploaded="onUploaded" />
```

While an image loads, the components show its average color behind it (SurgeMedia 0.3.0 or later), removed once it
has loaded: `placeholder="thumbhash"` shows a blurred preview instead (4 to 6 KiB more HTML per image),
`placeholder="none"` nothing. Set it for the whole app with `createSurgeMedia({ defaults: { placeholder: 'thumbhash' } })`.

With Tailwind CSS 4, declare the order of the layers first (`@layer theme, base, surge-media, components, utilities;` at
the top of your stylesheet, loaded before the theme): its reset would otherwise override the theme.

With server-side rendering, create the plugin for each request: delegated tokens belong to one user. Issue upload
tokens on your server with `createDelegatedToken()` from `@surge-media/client/server` (add `@surge-media/client`,
same version, to your dependencies).

Changes: [CHANGELOG](https://github.com/mahmoud-nb/surge-media/blob/main/packages/CHANGELOG.md).

## License

[MIT](./LICENSE). The SurgeMedia server (`@surge-media/core`) is distributed under its own license (BUSL-1.1).
