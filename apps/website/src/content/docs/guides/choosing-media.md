---
title: Choosing and displaying media
description: "Add a media picker, a form field and a gallery to your Vue or Nuxt application, with one folder per customer and tokens limited to that folder."
---

Your users can pick media from SurgeMedia without leaving your application: a product image, the photos of a listing, a film trailer. This guide shows how to add a field to a form, save the selection, display it, and give each customer their own folder. It uses `@surge-media/vue` and needs SurgeMedia 0.5.0 or later.

:::caution[The token limits access, not the display]
The `query`, `accept`, `folders` and `upload` props only change what is shown. A delegated token with the `media:read` scope reads **all** the media of the project, private media included. If your customers must not see each other's files, issue their tokens with `folderId`: see [One folder per customer](#one-folder-per-customer).
:::

## Which component to use

| Need | Component |
| --- | --- |
| A form field showing the selected media, with ordering and removal | `SmMediaField` |
| Your own button that opens a picker window | `SmMediaPicker` |
| A "Media" page to browse, with or without selection | `SmMediaBrowser` |
| A grid of thumbnails with a lightbox, for your visitors | `SmGallery` |

The [playground](https://playground.usesurgemedia.com/en/recipes/product-form) shows a complete form, with its code.

## Add a field to a form

```vue
<script setup lang="ts">
import { SmMediaField } from '@surge-media/vue'
import { ref } from 'vue'

const cover = ref<string | null>(null)
const photos = ref<string[]>([])
</script>

<template>
  <form method="post" action="/products">
    <SmMediaField v-model="cover" name="cover" label="Main image" :accept="['image']" required />
    <SmMediaField v-model="photos" name="photos" label="Other photos" multiple :max="5" />
    <button>Save</button>
  </form>
</template>
```

- **The value is an id**, or `null`; with `multiple`, the list of ids, in the chosen order. Save these ids with your content, never URLs: the URL of a private media item expires.
- **`name`** adds hidden inputs, for a plain HTML form. Without it, read `v-model`.
- **Validation stays yours**: `required` only shows that the field is required. Write your message in `error`, then call `focus()` on the component ref to take the user there.
- The order changes with "Move up" and "Move down" buttons, which work by keyboard and by touch.
- A media item deleted in the meantime stays in the value, flagged as not found, until the user removes it. The component never changes your content silently.

## Open the picker from your own button

```vue
<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmMediaPicker } from '@surge-media/vue'
import { ref } from 'vue'

const open = ref(false)

function insert([media]: Media[]) {
  // For example: insert the image into a text editor
}
</script>

<template>
  <button type="button" @click="open = true">Insert an image</button>
  <SmMediaPicker v-model:open="open" :accept="['image']" @select="insert" />
</template>
```

For a single media item, one click picks it and closes the window. For several (`multiple`), nothing is sent before the "Add" button, and Cancel or the Escape key keep the previous selection. With `inline`, the picker sits in the page, without a window, and each choice is sent right away.

The **Upload** tab appears when the token has the `media:upload` scope. An uploaded file goes to the folder shown and becomes the selected media item. To ask for alternative text before the upload, replace the content of the tab:

```vue
<SmMediaPicker v-model="cover" v-model:open="open">
  <template #upload="{ uploader }">
    <SmUploader v-bind="uploader" details />
  </template>
</SmMediaPicker>
```

With a **publishable key**, the picker only shows the project's public list, if it is enabled: no folders, no uploads. For a back office, use [delegated tokens](../../reference/sdks/#upload-files).

## Display the selected media

Read the media on your server from the saved ids, then pass them to the components: the page arrives complete, with no key in the browser.

```ts
// On your server, with a client that reads the project
async function readMedia(ids: string[]) {
  const media = await Promise.all(ids.map(id => client.media.get(id).catch((error) => {
    if (error.status === 404) return null // deleted since
    throw error
  })))
  return media.filter(item => item !== null)
}

const photos = await readMedia(product.photoIds)
```

```vue
<SmImage :media="cover" sizes="(min-width: 960px) 50vw, 100vw" priority />
<SmGallery :media="photos" label="Product photos" />
```

A deleted media item answers `404`: the example skips it and the rest of the page is displayed.

## One folder per customer

If your application has several customers, give each of them a folder of the project, and limit their token to that folder. It then becomes their root: lists, search, uploads and private files stop there.

**1. Create the folder** along with the customer's account, from your server, and keep its id:

```bash
curl -X POST "https://media.example.com/api/v1/projects/cm…/folders" \
  -H "Authorization: Bearer $SURGE_MEDIA_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"Customer 1042"}'
```

**2. Issue tokens with `folderId`**, after your own authentication:

```ts
import { createDelegatedToken, UPLOAD_SCOPES } from '@surge-media/client/server'

app.post('/api/surge-media/token', async (req, res) => {
  const user = req.user // your own authentication
  if (!user) return res.sendStatus(401)
  res.json(await createDelegatedToken({
    baseUrl: process.env.SURGE_MEDIA_URL!,
    projectId: process.env.SURGE_MEDIA_PROJECT!,
    secretKey: process.env.SURGE_MEDIA_SECRET_KEY!,
    scopes: UPLOAD_SCOPES,
    folderId: user.mediaFolderId, // never a value sent by the browser
    subject: String(user.id),
    origin: 'https://app.example.com',
  }))
})
```

To let customers organize their own subfolders, add `'media:write'` to the scopes and `folder-actions` to the component.

**3. Check the ids you receive.** A form can be tampered with: a customer could send the id of a media item that isn't theirs, and your server would display it. So read each media item again with a token limited to the same folder; anywhere else, the API answers `404`.

```ts
import { createSurgeClient } from '@surge-media/client'
import { createDelegatedToken, DISPLAY_SCOPES } from '@surge-media/client/server'

function customerClient(folderId: string) {
  const baseUrl = process.env.SURGE_MEDIA_URL!
  const projectId = process.env.SURGE_MEDIA_PROJECT!
  const secretKey = process.env.SURGE_MEDIA_SECRET_KEY!
  return createSurgeClient({
    baseUrl,
    projectId,
    getToken: () => createDelegatedToken({ baseUrl, projectId, secretKey, scopes: DISPLAY_SCOPES, folderId }),
  })
}

// When saving: throws if a media item is not in the customer's folder
const { media } = customerClient(user.mediaFolderId)
await Promise.all(photoIds.map(id => media.get(id)))
```

The details and limits of these tokens are in [Security & access control](../security/#limit-a-token-to-a-folder).

## Theme and Tailwind CSS

The optional theme lives in a CSS layer, `surge-media`, that your styles always override. With Tailwind CSS 4, its reset does so too, and strips borders and margins from the components. Declare the order of the layers at the top of your stylesheet, and load it before the theme:

```css
/* main.css */
@layer theme, base, surge-media, components, utilities;
@import "tailwindcss";
```

```ts
import './main.css'
import '@surge-media/vue/style.css'
```

With Nuxt: `css: ['~/assets/css/main.css', '@surge-media/vue/style.css']`, in that order.

## Statistics

Browsing to pick is not viewing: the thumbnails of the browser, the picker and the field don't count as views. Media displayed to your visitors do, if you turned on the [component signal](../../reference/sdks/#views-and-playbacks).
