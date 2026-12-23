<script setup lang="ts">
import { surgeImage, type Media } from '@surge-media/client'

const { data: items } = await useFetch<Media[]>('/api/media', { default: () => [] })
const first = computed(() => items.value[0])
</script>

<template>
  <main>
    <h1>SurgeMedia × Nuxt Image</h1>
    <p>
      <NuxtLink to="/gallery">
        Gallery (@surge-media/vue)
      </NuxtLink>
    </p>
    <p v-if="!first">
      No public image in the test project: check `.env.local` and the project listing.
    </p>
    <template v-else>
      <section>
        <h2>Responsive image (sizes)</h2>
        <NuxtImg v-bind="surgeImage(first)" sizes="sm:100vw md:50vw lg:640px" preload />
      </section>
      <section>
        <h2>Fixed size, densities</h2>
        <NuxtImg v-bind="surgeImage(first, { width: 320 })" densities="1x 2x" />
      </section>
      <section>
        <h2>Crop on the focal point</h2>
        <NuxtImg :src="first.urlTemplate ?? first.url" :alt="first.altText ?? ''" width="240" height="240" fit="cover" />
      </section>
      <section>
        <h2>Multi-format picture (AVIF, WebP)</h2>
        <NuxtPicture v-bind="surgeImage(first, { width: 480 })" format="avif,webp" sizes="sm:100vw md:480px" />
      </section>
      <section>
        <h2>All images (client-side navigation)</h2>
        <ul>
          <li v-for="media in items" :key="media.id">
            <NuxtLink :to="`/media/${media.id}`">
              <NuxtImg :src="media.urlTemplate ?? media.url" :alt="media.altText ?? ''" width="200" height="150" :modifiers="{ gravity: 'attention' }" />
            </NuxtLink>
          </li>
        </ul>
      </section>
    </template>
  </main>
</template>
