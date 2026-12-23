<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmGallery } from '@surge-media/vue'

const { data: items } = await useFetch<Media[]>('/api/gallery', { default: () => [] })
</script>

<template>
  <main>
    <NuxtLink to="/">
      Back
    </NuxtLink>
    <h1>SurgeMedia gallery</h1>
    <p>Media read by the server: the thumbnails are in the HTML, and the page holds no API key.</p>
    <SmGallery :media="items" label="Project media" captions />
  </main>
</template>
