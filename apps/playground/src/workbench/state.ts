import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { type LocationQuery, useRoute, useRouter } from 'vue-router'
import type { ComponentDoc, ExampleDoc } from '../docs/schema'
import { changedProps, type PropValues, sameValue, withoutKey } from '../docs/values'
import { locale, type Locale } from '../i18n'
import { theme } from '../preferences'
import type { PreviewBackground, PreviewResource, PreviewTheme, SignalBatch, SignalStatus } from '../preview/bridge'
import { decodeQuery, encodeQuery, validScenario } from './url-state'

/** Largeur de l'aperçu : préréglage ou valeur de la poignée (pixels), `full` = toute la place. */
export type PreviewWidth = number | 'full'

export interface PreviewSettings {
  width: PreviewWidth
  theme: PreviewTheme
  locale: Locale
  background: PreviewBackground
  /** Option `analytics` des composants (signal des composants, AN-3) ; coupée au départ. */
  analytics: boolean
}

export interface LoggedEvent {
  id: number
  name: string
  payload: unknown
  at: number
}

export interface LoggedSignal {
  id: number
  batch: SignalBatch
  at: number
}

const MAX_EVENTS = 50

function systemTheme(): PreviewTheme {
  if (theme.value !== 'system') return theme.value
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/**
 * État d'un atelier : valeurs saisies (brutes, éventuellement invalides), média, réglages de l'aperçu, retours de
 * l'iframe (HTML, fichiers, événements). L'adresse suit les props modifiées et le média (PG11).
 */
export function useWorkbench(doc: Ref<ComponentDoc>) {
  const route = useRoute()
  const router = useRouter()

  const values = ref<PropValues>({})
  const mediaId = ref<string | null>(null)
  /** Scénario simulé choisi ; null : celui par défaut de la fiche. */
  const scenario = ref<string | null>(null)
  const props = computed(() => changedProps(doc.value, values.value))

  // Thème et langue de l'aperçu indépendants de l'interface (§ 4.3) ; au départ, ceux de l'interface.
  const preview = ref<PreviewSettings>({ width: 'full', theme: systemTheme(), locale: locale.value, background: 'plain', analytics: false })

  const html = ref('')
  const resources = shallowRef<PreviewResource[]>([])
  const events = ref<LoggedEvent[]>([])
  let eventId = 0
  // Lots du signal relayés par l'aperçu (sans l'identifiant) et réponse du projet ; null : statistiques coupées.
  const signals = ref<LoggedSignal[]>([])
  const signalStatus = ref<SignalStatus | null>(null)
  let signalId = 0

  function load(query: LocationQuery) {
    const state = decodeQuery(doc.value, query)
    values.value = state.props
    mediaId.value = state.mediaId
    scenario.value = state.scenario
  }

  // Nouvelle fiche (autre composant de la page) : état repris de l'adresse, journal vidé.
  watch(() => doc.value.slug, () => {
    load(route.query)
    events.value = []
    signals.value = []
    html.value = ''
    resources.value = []
  }, { immediate: true })

  // Statistiques coupées ou rallumées : l'aperçu remonte les composants, l'état du signal repart de zéro.
  watch(() => preview.value.analytics, () => (signalStatus.value = null))

  // L'adresse suit l'état, sans nouvelle entrée d'historique à chaque frappe.
  let timer: ReturnType<typeof setTimeout> | undefined
  watch([props, mediaId, scenario], () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const query = encodeQuery(doc.value, { mediaId: mediaId.value, scenario: scenario.value, props: props.value })
      if (!sameValue(query, { ...route.query })) void router.replace({ query, hash: route.hash })
    }, 250)
  })

  function set(name: string, value: unknown) {
    values.value = value === undefined || value === '' ? withoutKey(values.value, name) : { ...values.value, [name]: value }
  }

  function reset(name?: string) {
    if (name === undefined) {
      values.value = {}
      return
    }
    set(name, undefined)
  }

  function applyExample(example: ExampleDoc) {
    values.value = structuredClone({ ...example.props })
    scenario.value = validScenario(doc.value, example.scenario ?? null)
  }

  function logEvent(name: string, payload: unknown, at: number) {
    events.value = [{ id: ++eventId, name, payload, at }, ...events.value].slice(0, MAX_EVENTS)
  }

  function logSignal(batch: SignalBatch, at: number) {
    signals.value = [{ id: ++signalId, batch, at }, ...signals.value].slice(0, MAX_EVENTS)
  }

  return { values, props, mediaId, scenario, preview, html, resources, events, signals, signalStatus, set, reset, applyExample, logEvent, logSignal }
}

export type Workbench = ReturnType<typeof useWorkbench>
