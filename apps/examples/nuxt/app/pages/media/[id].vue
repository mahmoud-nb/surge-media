<script setup lang="ts">
import { surgeImage, type Media } from '@surge-media/client'

const route = useRoute()
const { data: media } = await useFetch<Media>(`/api/media/${route.params.id}`)
</script>

<template>
  <main>
    <NuxtLink to="/">
      Back
    </NuxtLink>
    <template v-if="media">
      <h1>{{ media.title ?? media.filename }}</h1>
      <NuxtPicture v-bind="surgeImage(media)" format="avif,webp" sizes="sm:100vw lg:960px" />
    </template>
  </main>
</template>
