import type { MediaKind } from '@surge-media/client'
import type { Locale } from '../i18n'

/**
 * Fiche d'un composant (architecture-playground.md, § 4.4, PG8) : source unique des contrôles de l'atelier, du
 * code généré, de l'état dans l'adresse et de la table de référence. Un test vérifie qu'elle couvre exactement les
 * props et les événements réels du composant, avec les mêmes valeurs par défaut.
 */
export type Localized = Readonly<Record<Locale, string>>

/** Groupes du panneau des props, dans cet ordre. */
export const PROP_GROUPS = ['media', 'framing', 'responsive', 'loading', 'accessibility', 'advanced'] as const
export type PropGroup = (typeof PROP_GROUPS)[number]

export type PropControl
  /** Interrupteur (booléen). */
  = | { kind: 'switch' }
  /** Liste fermée ; l'entrée vide = valeur par défaut. */
    | { kind: 'select', options: readonly string[] }
  /** Champ libre avec suggestions ; `validate` refuse une valeur inutilisable (adresse, saisie). */
    | { kind: 'text', suggestions?: readonly string[], validate?: (value: string) => boolean, maxLength?: number }
  /** Nombre entier borné. */
    | { kind: 'number', min: number, max: number, step?: number }
  /** Liste de nombres entiers (`widths`), séparés par des virgules. */
    | { kind: 'numberList', min: number, max: number, maxItems: number, suggestions?: readonly string[] }
  /** Choix multiple dans une liste fermée (`formats`). */
    | { kind: 'choices', options: readonly string[] }
  /** Un préréglage parmi ceux du projet (intégrés + projet). */
    | { kind: 'preset' }
  /** Plusieurs préréglages du projet. */
    | { kind: 'presets' }
  /** Objet `transform` : qualité, rotation, miroir, fond. */
    | { kind: 'transform' }
  /** Lignes `sources` d'un `<picture>` : media query + rapport. */
    | { kind: 'artSources' }

export interface PropDoc {
  /** Type TypeScript affiché dans la référence. */
  type: string
  /** Valeur par défaut du composant (undefined : aucune ; booléens : false). */
  default?: unknown
  group: PropGroup
  /** false : prop documentée seulement (le média, fourni par l'atelier). */
  control: PropControl | false
  description: Localized
}

export interface EventDoc {
  payload: string
  description: Localized
}

export interface ExampleDoc {
  id: string
  title: Localized
  /** Props de l'exemple (les autres reprennent leur valeur par défaut). */
  props: Readonly<Record<string, unknown>>
}

/** Identifiant qu'un vrai site utiliserait pour ce cas (PG3) ; l'aperçu et le code s'en servent. */
export type DocCredential = 'publishable' | 'delegated'

export interface ComponentDoc {
  name: string
  /** Segment d'adresse (`sm-image`). */
  slug: string
  package: '@surge-media/vue'
  /** Genre des médias proposés par le sélecteur. */
  kind: MediaKind
  credential: DocCredential
  summary: Localized
  props: Readonly<Record<string, PropDoc>>
  events: Readonly<Record<string, EventDoc>>
  examples: readonly ExampleDoc[]
}

/** Aide au typage des fiches (aucune transformation). */
export function defineComponentDoc<T extends ComponentDoc>(doc: T): T {
  return doc
}

/** Props réglables, dans l'ordre de la fiche. */
export function editableProps(doc: ComponentDoc): [string, PropDoc & { control: PropControl }][] {
  return Object.entries(doc.props).filter((entry): entry is [string, PropDoc & { control: PropControl }] => entry[1].control !== false)
}
