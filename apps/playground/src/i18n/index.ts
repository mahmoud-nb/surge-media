import { ref } from 'vue'
import { en } from './en'
import { fr, type Messages } from './fr'

/**
 * Langues du playground : français (par défaut) et anglais, dans l'adresse (`/fr/…`, `/en/…`). Pas de vue-i18n :
 * catalogues typés et une fonction `t()` (PG6). La langue vient de la route (src/router.ts) ; le choix explicite
 * du visiteur est gardé dans le navigateur pour la redirection de `/`.
 */
export const LOCALES = ['fr', 'en'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'fr'

export const CATALOGS: Record<Locale, Messages> = { fr, en }

type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>
}[keyof T & string]

/** Clé d'un texte (`header.docs`, `nav.items.images`…), vérifiée par le compilateur. */
export type MessageKey = Leaves<Messages>

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

const STORAGE_KEY = 'playground-locale'

/** Langue choisie par le visiteur, sinon celle du navigateur (anglais si elle commence par `en`), sinon le français. */
export function preferredLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (isLocale(stored)) return stored
  }
  catch {}
  if (typeof navigator !== 'undefined') {
    for (const language of navigator.languages ?? [navigator.language]) {
      const base = language?.toLowerCase().split('-')[0]
      if (isLocale(base)) return base
    }
  }
  return DEFAULT_LOCALE
}

/** Garde le choix explicite du visiteur (sélecteur de langue). */
export function rememberLocale(value: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, value)
  }
  catch {}
}

/** Langue courante : suivie par les composants (plugin) et par `t()`. */
export const locale = ref<Locale>(DEFAULT_LOCALE)

export function translate(messages: Messages, key: MessageKey, params: Record<string, string | number> = {}): string {
  let node: unknown = messages
  for (const part of key.split('.')) node = node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined
  const text = typeof node === 'string' ? node : key
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match))
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(CATALOGS[locale.value], key, params)
}

/** Pour les composants : `const { t, locale } = useI18n()`. */
export function useI18n() {
  return { t, locale }
}
