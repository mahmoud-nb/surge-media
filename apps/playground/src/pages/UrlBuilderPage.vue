<script setup lang="ts">
/**
 * Générateur d'URL de transformation (§ 11, piste 4) : réglages → URL canonique en direct (`buildTransform()`,
 * `mediaUrl()`), dimensions prévues (`outputSize()`), aperçu, format et poids réels (`HEAD`), code. Les URL marchent
 * sans SDK, dans n'importe quel langage. L'aperçu attend une pause dans la saisie : chaque URL nouvelle crée un dérivé
 * sur le serveur de la démo.
 */
import {
  buildTransform,
  DEFAULT_MAX_DIMENSION,
  formatBytes,
  type Media,
  mediaUrl,
  outputSize,
  parseAspect,
  type TransformFit,
  type TransformFlip,
  type TransformFormat,
  type TransformGravity,
  type TransformOptions,
  transformMode,
  type TransformRotation,
} from '@surge-media/client'
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { jsLiteral } from '../codegen/format'
import CatalogStatus from '../data/CatalogStatus.vue'
import { useMediaCatalog, useProject } from '../data/catalog'
import MediaPicker from '../data/MediaPicker.vue'
import { usePresetNames } from '../data/presets'
import { useSelection } from '../data/use-selection'
import { useI18n } from '../i18n'
import UiAlert from '../ui/UiAlert.vue'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiPageHeader from '../ui/UiPageHeader.vue'
import UiSegmented from '../ui/UiSegmented.vue'
import UiTabs from '../ui/UiTabs.vue'
import { fetchResourceHead, formatLabel } from '../workbench/resources'

const { t, locale } = useI18n()
const id = useId()
const { state, message, reload } = useMediaCatalog('image', { visibility: 'public' })
const { selectedId, media } = useSelection(() => state.value.items, item => item.focalPoint !== null)
const project = useProject()
const presets = usePresetNames()

const FITS: readonly TransformFit[] = ['cover', 'contain', 'fill', 'inside', 'outside']
const GRAVITIES: readonly TransformGravity[] = ['focal', 'center', 'north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'attention', 'entropy']
const ROTATIONS: readonly TransformRotation[] = [0, 90, 180, 270]
const FLIPS = ['', 'h', 'v', 'hv'] as const
const ASPECTS = ['', '1', '4/3', '3/2', '16/9', '21/9', '9/16'] as const
const DPRS = [1, 1.5, 2, 2.5, 3] as const

const mode = ref<'params' | 'preset'>('params')
const width = ref<number | ''>(800)
const height = ref<number | ''>('')
const aspect = ref<typeof ASPECTS[number]>('16/9')
const fit = ref<TransformFit>('cover')
const gravity = ref<TransformGravity>('focal')
const quality = ref<number | ''>('')
const rotate = ref<TransformRotation>(0)
const flip = ref<typeof FLIPS[number]>('')
const background = ref('')
const dpr = ref<typeof DPRS[number]>(1)
const crop = ref({ x: '' as number | '', y: '' as number | '', width: '' as number | '', height: '' as number | '' })
const preset = ref('preview')
const format = ref<TransformFormat>('avif')

const formats = computed<TransformFormat[]>(() => project.value?.transformFormats ?? ['jpg', 'webp', 'avif'])
watch(formats, (list) => {
  if (!list.includes(format.value)) format.value = list.includes('webp') ? 'webp' : list[0] ?? 'jpg'
})
const maxDimension = computed(() => project.value?.transformMaxDimension ?? DEFAULT_MAX_DIMENSION)
const presetsOnly = computed(() => Boolean(media.value && project.value && transformMode(project.value.transformPolicy, media.value) === 'presets'))
watch(presetsOnly, (only) => {
  if (only) mode.value = 'preset'
}, { immediate: true })

const number = (value: number | '') => (value === '' ? undefined : Number(value))
/** Hauteur tirée du rapport quand il est choisi (avec une largeur). */
const aspectHeight = computed(() => {
  const ratio = aspect.value ? parseAspect(aspect.value) : null
  const w = number(width.value)
  return ratio && w ? Math.round(w / ratio) : undefined
})

const options = computed<TransformOptions>(() => {
  const value: TransformOptions = {}
  const w = number(width.value)
  const h = aspect.value ? aspectHeight.value : number(height.value)
  if (w !== undefined) value.width = w
  if (h !== undefined) value.height = h
  if (w !== undefined && h !== undefined && fit.value !== 'cover') value.fit = fit.value
  if (w !== undefined && h !== undefined && gravity.value !== 'focal') value.gravity = gravity.value
  const region = crop.value
  if (region.x !== '' && region.y !== '' && region.width !== '' && region.height !== '') {
    value.crop = { x: Number(region.x), y: Number(region.y), width: Number(region.width), height: Number(region.height) }
  }
  if (rotate.value !== 0) value.rotate = rotate.value
  if (flip.value) value.flip = flip.value as TransformFlip
  const q = number(quality.value)
  if (q !== undefined) value.quality = q
  if (background.value) value.background = background.value.replace(/^#/, '').toLowerCase()
  if (dpr.value !== 1) value.dpr = dpr.value
  return value
})

const result = computed(() => {
  if (!media.value) return { url: null, segment: null, size: null, error: null }
  try {
    if (mode.value === 'preset') {
      return { url: mediaUrl(media.value, { preset: preset.value, format: format.value }), segment: preset.value, size: null, error: null }
    }
    const segment = buildTransform(options.value, maxDimension.value) || 'full'
    const source = media.value.width && media.value.height ? { width: media.value.width, height: media.value.height } : null
    return {
      url: mediaUrl(media.value, { transform: options.value, format: format.value, maxDimension: maxDimension.value }),
      segment,
      size: source ? outputSize(options.value, source, maxDimension.value) : null,
      error: null,
    }
  }
  catch (error) {
    return { url: null, segment: null, size: null, error: error instanceof Error ? error.message : String(error) }
  }
})

// Aperçu et poids après une pause de la saisie (un dérivé par URL nouvelle sur le serveur).
const previewUrl = ref<string | null>(null)
const details = shallowRef<{ type: string | null, size: number | null } | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let request = 0
watch(() => result.value.url, (url) => {
  clearTimeout(timer)
  timer = setTimeout(async () => {
    previewUrl.value = url
    details.value = null
    if (!url) return
    const current = ++request
    const head = await fetchResourceHead(url)
    if (current === request) details.value = head
  }, 500)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(timer))

const weight = computed(() => {
  const size = details.value?.size
  if (!size) return null
  const original = media.value?.size
  const formatted = formatBytes(size, locale.value)
  if (!original) return formatted
  const percent = new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(size / original - 1)
  return t('inspector.savingValue', { size: formatted, original: formatBytes(original, locale.value), percent })
})

const codeTarget = ref<'client' | 'html'>('client')
const codeItems = computed(() => [
  { value: 'client' as const, label: 'Client JavaScript' },
  { value: 'html' as const, label: 'HTML' },
])
function clientCode(item: Media | null): string {
  const request = mode.value === 'preset' ? { preset: preset.value, format: format.value } : { transform: options.value, format: format.value }
  return [
    `import { mediaUrl } from '@surge-media/client'`,
    '',
    `// media = await client.media.get(${jsLiteral(item?.id ?? 'cm…')})`,
    `const url = mediaUrl(media, ${jsLiteral(request)})`,
  ].join('\n')
}
const htmlCode = computed(() => {
  const url = result.value.url ?? ''
  const size = result.value.size
  const attributes = [`src="${url}"`]
  if (size) attributes.push(`width="${size.width}"`, `height="${size.height}"`)
  attributes.push(`alt="${(media.value?.altText ?? '').replaceAll('"', '&quot;')}"`, 'loading="lazy"', 'decoding="async"')
  return `<img\n  ${attributes.join('\n  ')}\n>`
})

const FIELD = 'h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-sm aria-[invalid=true]:border-destructive disabled:opacity-60'
const LABEL = 'block text-sm font-medium'
const field = (name: string) => `${id}-${name}`
</script>

<template>
  <UiPageHeader />

  <CatalogStatus :state="state" :message="message" @retry="reload">
    <div v-if="media" class="grid grid-cols-1 gap-8 xl:grid-cols-[22rem_minmax(0,1fr)] xl:items-start">
      <form class="space-y-6 rounded-2xl border border-border bg-surface p-4" :aria-label="t('urlBuilder.settings')" @submit.prevent>
        <MediaPicker v-model="selectedId" :items="state.items" kind="image" />

        <UiSegmented
          v-model="mode"
          :legend="t('urlBuilder.mode')"
          :options="[{ value: 'params', label: t('urlBuilder.params') }, { value: 'preset', label: t('urlBuilder.preset') }]"
        />
        <UiAlert v-if="presetsOnly" variant="warning">
          <p>{{ t('urlBuilder.presetsOnly', { policy: project?.transformPolicy ?? '' }) }}</p>
        </UiAlert>

        <div v-if="mode === 'preset'" class="space-y-1.5">
          <label :for="field('preset')" :class="LABEL">{{ t('urlBuilder.fields.preset') }}</label>
          <select :id="field('preset')" v-model="preset" :class="FIELD">
            <option v-for="name in presets" :key="name" :value="name">
              {{ name }}
            </option>
          </select>
        </div>

        <template v-else>
          <fieldset class="space-y-3">
            <legend class="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {{ t('urlBuilder.groups.size') }}
            </legend>
            <div class="grid grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label :for="field('width')" :class="LABEL">{{ t('urlBuilder.fields.width') }}</label>
                <input :id="field('width')" v-model.number="width" type="number" min="1" :max="maxDimension" inputmode="numeric" :class="FIELD">
              </div>
              <div class="space-y-1.5">
                <label :for="field('height')" :class="LABEL">{{ t('urlBuilder.fields.height') }}</label>
                <input
                  :id="field('height')"
                  :value="aspect ? (aspectHeight ?? '') : height"
                  type="number"
                  min="1"
                  :max="maxDimension"
                  inputmode="numeric"
                  :disabled="Boolean(aspect)"
                  :aria-describedby="aspect ? field('height-hint') : undefined"
                  :class="FIELD"
                  @input="height = ($event.target as HTMLInputElement).value === '' ? '' : Number(($event.target as HTMLInputElement).value)"
                >
              </div>
            </div>
            <p v-if="aspect" :id="field('height-hint')" class="text-xs text-muted-foreground">
              {{ t('urlBuilder.heightFromAspect') }}
            </p>
            <div class="space-y-1.5">
              <label :for="field('aspect')" :class="LABEL">{{ t('urlBuilder.fields.aspect') }}</label>
              <select :id="field('aspect')" v-model="aspect" :class="FIELD">
                <option v-for="value in ASPECTS" :key="value" :value="value">
                  {{ value || t('urlBuilder.none') }}
                </option>
              </select>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label :for="field('fit')" :class="LABEL">{{ t('urlBuilder.fields.fit') }}</label>
                <select :id="field('fit')" v-model="fit" :class="FIELD">
                  <option v-for="value in FITS" :key="value" :value="value">
                    {{ value }}
                  </option>
                </select>
              </div>
              <div class="space-y-1.5">
                <label :for="field('gravity')" :class="LABEL">{{ t('urlBuilder.fields.gravity') }}</label>
                <select :id="field('gravity')" v-model="gravity" :class="FIELD">
                  <option v-for="value in GRAVITIES" :key="value" :value="value">
                    {{ value }}
                  </option>
                </select>
              </div>
            </div>
            <div class="space-y-1.5">
              <label :for="field('dpr')" :class="LABEL">{{ t('urlBuilder.fields.dpr') }}</label>
              <select :id="field('dpr')" v-model.number="dpr" :class="FIELD">
                <option v-for="value in DPRS" :key="value" :value="value">
                  {{ value }}x
                </option>
              </select>
            </div>
          </fieldset>

          <fieldset class="space-y-3">
            <legend class="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {{ t('urlBuilder.groups.crop') }}
            </legend>
            <p :id="field('crop-hint')" class="text-xs text-muted-foreground">
              {{ t('urlBuilder.cropHint', { width: media.width ?? '?', height: media.height ?? '?' }) }}
            </p>
            <div class="grid grid-cols-2 gap-3">
              <div v-for="key in (['x', 'y', 'width', 'height'] as const)" :key="key" class="space-y-1.5">
                <label :for="field(`crop-${key}`)" :class="LABEL">{{ t(`urlBuilder.crop.${key}`) }}</label>
                <input
                  :id="field(`crop-${key}`)"
                  v-model.number="crop[key]"
                  type="number"
                  :min="key === 'x' || key === 'y' ? 0 : 1"
                  inputmode="numeric"
                  :aria-describedby="field('crop-hint')"
                  :class="FIELD"
                >
              </div>
            </div>
          </fieldset>

          <fieldset class="space-y-3">
            <legend class="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {{ t('urlBuilder.groups.adjust') }}
            </legend>
            <div class="grid grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label :for="field('rotate')" :class="LABEL">{{ t('urlBuilder.fields.rotate') }}</label>
                <select :id="field('rotate')" v-model.number="rotate" :class="FIELD">
                  <option v-for="value in ROTATIONS" :key="value" :value="value">
                    {{ value }}°
                  </option>
                </select>
              </div>
              <div class="space-y-1.5">
                <label :for="field('flip')" :class="LABEL">{{ t('urlBuilder.fields.flip') }}</label>
                <select :id="field('flip')" v-model="flip" :class="FIELD">
                  <option v-for="value in FLIPS" :key="value" :value="value">
                    {{ value ? t(`urlBuilder.flips.${value}`) : t('urlBuilder.none') }}
                  </option>
                </select>
              </div>
              <div class="space-y-1.5">
                <label :for="field('quality')" :class="LABEL">{{ t('urlBuilder.fields.quality') }}</label>
                <input :id="field('quality')" v-model.number="quality" type="number" min="1" max="100" inputmode="numeric" :placeholder="t('urlBuilder.auto')" :class="FIELD">
              </div>
              <div class="space-y-1.5">
                <label :for="field('background')" :class="LABEL">{{ t('urlBuilder.fields.background') }}</label>
                <input
                  :id="field('background')"
                  v-model.trim="background"
                  type="text"
                  maxlength="7"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="ffffff"
                  :class="[FIELD, 'font-mono']"
                >
              </div>
            </div>
          </fieldset>
        </template>

        <div class="space-y-1.5">
          <label :for="field('format')" :class="LABEL">{{ t('urlBuilder.fields.format') }}</label>
          <select :id="field('format')" v-model="format" :class="FIELD">
            <option v-for="value in formats" :key="value" :value="value">
              {{ value.toUpperCase() }}
            </option>
          </select>
        </div>
      </form>

      <div class="min-w-0 space-y-6">
        <section :aria-labelledby="field('url')" class="space-y-3">
          <h2 :id="field('url')" class="text-xl font-semibold tracking-tight">
            {{ t('urlBuilder.url') }}
          </h2>
          <UiAlert v-if="result.error" variant="error" live>
            <p>{{ t('urlBuilder.invalid', { message: result.error }) }}</p>
          </UiAlert>
          <template v-else-if="result.url">
            <UiCodeBlock :code="result.url" language="bash" :label="t('urlBuilder.urlRegion')" />
            <dl class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt class="text-muted-foreground">
                  {{ t('urlBuilder.segment') }}
                </dt>
                <dd class="font-mono break-all">
                  {{ result.segment }}
                </dd>
              </div>
              <div>
                <dt class="text-muted-foreground">
                  {{ t('urlBuilder.dimensions') }}
                </dt>
                <dd class="font-mono">
                  {{ result.size ? `${result.size.width} × ${result.size.height}` : '—' }}
                </dd>
              </div>
              <div>
                <dt class="text-muted-foreground">
                  {{ t('urlBuilder.format') }}
                </dt>
                <dd class="font-mono">
                  {{ formatLabel(details?.type ?? null) ?? '—' }}
                </dd>
              </div>
              <div>
                <dt class="text-muted-foreground">
                  {{ t('urlBuilder.weight') }}
                </dt>
                <dd>{{ weight ?? '—' }}</dd>
              </div>
            </dl>
          </template>
        </section>

        <section :aria-labelledby="field('preview')" class="space-y-3">
          <h2 :id="field('preview')" class="text-xl font-semibold tracking-tight">
            {{ t('urlBuilder.preview') }}
          </h2>
          <div class="bg-checker flex min-h-40 items-center justify-center overflow-hidden rounded-2xl border border-border p-4">
            <img
              v-if="previewUrl"
              :key="previewUrl"
              :src="previewUrl"
              :alt="media.altText ?? ''"
              :width="result.size?.width"
              :height="result.size?.height"
              class="h-auto max-h-[32rem] max-w-full object-contain"
              decoding="async"
            >
          </div>
        </section>

        <section :aria-labelledby="field('code')" class="space-y-3">
          <h2 :id="field('code')" class="text-xl font-semibold tracking-tight">
            {{ t('code.title') }}
          </h2>
          <UiTabs v-model="codeTarget" :items="codeItems" :label="t('code.targets')">
            <template #client>
              <UiCodeBlock :code="clientCode(media)" language="ts" :label="t('code.region', { target: 'Client JavaScript', file: 'url.ts' })" />
            </template>
            <template #html>
              <UiCodeBlock :code="htmlCode" language="html" :label="t('code.region', { target: 'HTML', file: 'index.html' })" />
            </template>
          </UiTabs>
        </section>
      </div>
    </div>
  </CatalogStatus>
</template>
