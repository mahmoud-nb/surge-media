import type { ComponentDoc } from '../docs/schema'
import type { PropValues } from '../docs/values'
import type { Locale, MessageKey } from '../i18n'

/** Langages colorés par Shiki (chargés à la demande). */
export type CodeLanguage = 'ts' | 'tsx' | 'vue' | 'astro' | 'html' | 'bash' | 'json' | 'css'

export interface CodeBlock {
  language: CodeLanguage
  code: string
  /** Fichier ou étape montrés au-dessus du bloc (`main.ts`, `npm`). */
  file?: string
}

export interface GeneratedCode {
  /** Code de l'exemple (props modifiées seulement, PG10). */
  main: CodeBlock
  /** Configuration repliable : installation, plugin ou client, route du serveur de jetons. */
  setup: CodeBlock[]
}

/** Ce que reçoit un générateur : la fiche, les props modifiées, le média de l'aperçu et les valeurs publiques. */
export interface CodeContext {
  doc: ComponentDoc
  /** Props modifiées seulement, validées, dans l'ordre de la fiche (`changedProps`). */
  props: PropValues
  mediaId: string | null
  /** Statistiques allumées dans l'aperçu : option `analytics` (signal des composants, core 0.4.0). */
  analytics?: boolean
  connection: {
    baseUrl: string
    projectId: string
    /** Clé publique (publique de toute façon) ; jamais de clé secrète dans le code généré. */
    publishableKey: string
  }
  /** Langue de l'interface (textes de la fiche repris dans le code). */
  locale: Locale
  /** Textes des commentaires, dans la langue de l'interface. */
  t: (key: MessageKey) => string
}

export interface CodeTarget {
  id: 'client' | 'vue' | 'react' | 'svelte'
  /** Nom du framework (non traduit). */
  label: string
  /** `soon` : onglet visible, sans code inventé (PG9). */
  status: 'ready' | 'soon'
  /** null : pas de code pour ce composant avec cette cible. */
  generate?: (context: CodeContext) => GeneratedCode | null
}

export const MEDIA_PLACEHOLDER = 'cm…'
export const PUBLISHABLE_PLACEHOLDER = 'sm_pk_…'
export const TOKEN_ROUTE = '/api/surge-media/token'
/** Route des jetons d'envoi (portée `media:upload` en plus). */
export const UPLOAD_TOKEN_ROUTE = '/api/surge-media/upload-token'
