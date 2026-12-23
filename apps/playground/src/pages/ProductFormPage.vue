<script setup lang="ts">
/**
 * Recette « Formulaire produit » (architecture-browse.md, § 12) : deux SmMediaField dans un formulaire ordinaire, avec
 * la validation de l'application. Rien n'est envoyé : la page montre les données du formulaire (FormData), telles qu'un
 * serveur les recevrait. Jetons délégués, comme dans un vrai back-office : dossiers et médias privés, envoi en local.
 */
import { createSurgeMediaContext, SmMediaField, SURGE_MEDIA_KEY } from '@surge-media/vue'
import { computed, nextTick, provide, reactive, ref, useId } from 'vue'
import { config, configured, isDemo } from '../config'
import { browsePurpose, fetchToken } from '../data/clients'
import { useI18n } from '../i18n'
import UiAlert from '../ui/UiAlert.vue'
import UiButton from '../ui/UiButton.vue'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiPageHeader from '../ui/UiPageHeader.vue'
import { productFormSnippet } from './snippets'

const { t, locale } = useI18n()
const id = useId()

const context = createSurgeMediaContext(configured
  ? { baseUrl: config.baseUrl, projectId: config.projectId, getToken: () => fetchToken(browsePurpose), locale }
  : { locale })
provide(SURGE_MEDIA_KEY, context)
void context.refreshProject()

const MAX_PHOTOS = 5
const name = ref('')
const cover = ref<string | null>(null)
const photos = ref<string[]>([])
const errors = reactive({ name: false, cover: false })
const nameInput = ref<HTMLInputElement | null>(null)
const coverField = ref<{ focus: () => void } | null>(null)
const received = ref<string | null>(null)
const resultTitle = ref<HTMLElement | null>(null)

async function submit(event: Event) {
  errors.name = !name.value.trim()
  errors.cover = !cover.value
  received.value = null
  if (errors.name) return nameInput.value?.focus()
  if (errors.cover) return coverField.value?.focus()
  const data = new FormData(event.target as HTMLFormElement)
  received.value = JSON.stringify({ name: data.get('name'), cover: data.get('cover'), photos: data.getAll('photos') }, null, 2)
  await nextTick()
  resultTitle.value?.focus()
}

const code = computed(() => productFormSnippet(t, MAX_PHOTOS))
</script>

<template>
  <UiPageHeader>
    <ul class="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>{{ t('productForm.points.value') }}</li>
      <li>{{ t('productForm.points.form') }}</li>
      <li>{{ t('productForm.points.validation') }}</li>
    </ul>
  </UiPageHeader>

  <UiAlert class="mb-6">
    <p>{{ isDemo ? t('workbench.pickerDemoNotice') : t('workbench.pickerNotice') }}</p>
  </UiAlert>

  <div class="grid grid-cols-1 gap-10 xl:grid-cols-2 xl:items-start">
    <section :aria-labelledby="`${id}-form`" class="min-w-0 space-y-4">
      <h2 :id="`${id}-form`" class="text-xl font-semibold tracking-tight">
        {{ t('productForm.form') }}
      </h2>
      <form novalidate class="space-y-6 rounded-2xl border border-border bg-surface p-4 sm:p-6" @submit.prevent="submit">
        <div>
          <label :for="`${id}-name`" class="mb-1 block font-medium">{{ t('productForm.name') }}</label>
          <input
            :id="`${id}-name`"
            ref="nameInput"
            v-model="name"
            name="name"
            type="text"
            autocomplete="off"
            required
            :aria-invalid="errors.name"
            :aria-describedby="errors.name ? `${id}-name-error` : undefined"
            class="h-11 w-full rounded-lg border border-input bg-surface px-3 aria-[invalid=true]:border-destructive"
          >
          <p v-if="errors.name" :id="`${id}-name-error`" class="mt-1 text-sm text-destructive">
            {{ t('productForm.nameError') }}
          </p>
        </div>
        <SmMediaField
          ref="coverField"
          v-model="cover"
          name="cover"
          required
          :accept="['image']"
          :label="t('productForm.cover')"
          :help="t('productForm.coverHelp')"
          :error="errors.cover ? t('productForm.coverError') : undefined"
          @change="errors.cover = false"
        />
        <SmMediaField
          v-model="photos"
          name="photos"
          multiple
          :max="MAX_PHOTOS"
          :accept="['image', 'video']"
          :label="t('productForm.photos')"
          :help="t('productForm.photosHelp')"
        />
        <UiButton type="submit">
          {{ t('productForm.submit') }}
        </UiButton>
      </form>
      <UiAlert v-if="errors.name || errors.cover" variant="error" live>
        <p>{{ t('productForm.invalid') }}</p>
      </UiAlert>
      <section v-if="received" :aria-labelledby="`${id}-result`" class="space-y-3">
        <h3 :id="`${id}-result`" ref="resultTitle" tabindex="-1" class="font-semibold">
          {{ t('productForm.result') }}
        </h3>
        <p class="text-sm text-muted-foreground">
          {{ t('productForm.resultHint') }}
        </p>
        <UiCodeBlock :code="received" language="json" :label="t('install.region', { file: 'FormData' })" :copyable="false" />
      </section>
    </section>

    <section :aria-labelledby="`${id}-code`" class="min-w-0 space-y-4">
      <h2 :id="`${id}-code`" class="text-xl font-semibold tracking-tight">
        {{ t('productForm.code') }}
      </h2>
      <UiCodeBlock :code="code" language="vue" :label="t('install.region', { file: 'ProductForm.vue' })" />
    </section>
  </div>
</template>
