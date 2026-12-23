import type { Media, MediaKind, MediaVisibility } from '@surge-media/client'
import type { Locale } from '../i18n'

/**
 * Fiche d'un composant (architecture-playground.md, § 4.4, PG8) : source unique des contrôles de l'atelier, du
 * code généré, de l'état dans l'adresse et de la table de référence. Un test vérifie qu'elle couvre exactement les
 * props et les événements réels du composant, avec les mêmes valeurs par défaut.
 */
export type Localized = Readonly<Record<Locale, string>>

/** Groupes du panneau des props, dans cet ordre. */
export const PROP_GROUPS = ['media', 'framing', 'responsive', 'playback', 'loading', 'upload', 'accessibility', 'advanced'] as const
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
  /** Filtres d'une liste de médias, réduits ici au genre : `{ kind: 'image' }`, ou `{}` pour tous. */
    | { kind: 'mediaQuery' }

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
  /** Scénario simulé de l'exemple (sinon celui par défaut de la fiche). */
  scenario?: string
}

/**
 * État difficile à obtenir avec de vraies données (§ 6.3) : le média choisi, modifié dans le navigateur (rien n'est
 * envoyé au serveur) — dérivé introuvable, vidéo en préparation, son sans pochette…
 */
export interface ScenarioDoc {
  id: string
  title: Localized
  apply: (media: Media) => Media
  /**
   * Props imposées à l'aperçu pendant le scénario, hors du code montré (`watch: false` : sinon le suivi du
   * traitement remplacerait aussitôt l'état simulé par le vrai).
   */
  props?: Readonly<Record<string, unknown>>
}

export interface SlotDoc {
  /** Props de l'emplacement (`{ media: Media }`). */
  props: string
  description: Localized
}

/**
 * Identifiant qu'un vrai site utiliserait pour ce cas (PG3) ; l'aperçu et le code s'en servent : clé publique pour
 * l'affichage public, jetons délégués de lecture (médias privés) ou d'envoi. `manage` : jetons de lecture, avec les
 * actions sur les dossiers en mode local seulement (la démo protège son contenu) ; `pick` : pareil, avec l'envoi.
 */
export type DocCredential = 'publishable' | 'delegated' | 'upload' | 'manage' | 'pick'

/** Média de l'atelier : genre proposé par le sélecteur et prop qui le reçoit. */
export interface DocMedia {
  /** `any` : tous les genres (`SmMedia`, `SmThumbnail`). */
  kind: MediaKind | 'any'
  /**
   * `media` : l'objet entier ; `processing` : son état de traitement (`SmProcessingStatus`) ; `list` : tous les médias
   * de l'atelier, sans sélecteur (`SmLightbox`).
   */
  prop: 'media' | 'processing' | 'list'
  /** Visibilité des médias proposés ; par défaut, les médias publics (clé publique) ou tous (jetons délégués). */
  visibility?: MediaVisibility
}

export interface ComponentDoc {
  name: string
  /** Segment d'adresse (`sm-image`). */
  slug: string
  package: '@surge-media/vue'
  /** Média fourni par l'atelier ; null : le composant n'en reçoit pas (`SmUploader`). */
  media: DocMedia | null
  credential: DocCredential
  /** Props toujours données, montrées dans le code : sans elles, le composant n'a rien à afficher (`SmGallery`). */
  base?: Readonly<Record<string, unknown>>
  /** `v-model` montré dans le code : variable, et sa valeur de départ selon la valeur de `prop` (sinon : pas de `v-model`). */
  model?: { name: string, prop: string, initial: Readonly<Record<string, null | readonly []>> }
  /** Fenêtre fermée au départ : texte du bouton qui met la prop `open` à vrai, dans l'aperçu et dans le code. */
  trigger?: Localized
  summary: Localized
  props: Readonly<Record<string, PropDoc>>
  events: Readonly<Record<string, EventDoc>>
  slots?: Readonly<Record<string, SlotDoc>>
  examples: readonly ExampleDoc[]
  scenarios?: readonly ScenarioDoc[]
  /** Scénario montré au départ (`SmProcessingStatus` : une vidéo en cours de traitement). */
  defaultScenario?: string
}

/** Bouton d'ouverture à montrer : aucun quand le composant est posé dans la page (`inline`). */
export function triggerOf(doc: Pick<ComponentDoc, 'trigger'>, props: Readonly<Record<string, unknown>>): Localized | null {
  return doc.trigger && props.inline !== true ? doc.trigger : null
}

/** Aide au typage des fiches (aucune transformation). */
export function defineComponentDoc<T extends ComponentDoc>(doc: T): T {
  return doc
}

/** Props réglables, dans l'ordre de la fiche. */
export function editableProps(doc: ComponentDoc): [string, PropDoc & { control: PropControl }][] {
  return Object.entries(doc.props).filter((entry): entry is [string, PropDoc & { control: PropControl }] => entry[1].control !== false)
}

/** Valeur `scenario` des données réelles, sans simulation. */
export const REAL_SCENARIO = 'real'

/** Scénario d'une fiche, ou null pour les données réelles (identifiant inconnu compris). */
export function findScenario(doc: ComponentDoc, id: string | null | undefined): ScenarioDoc | null {
  const wanted = id ?? doc.defaultScenario ?? REAL_SCENARIO
  return doc.scenarios?.find(scenario => scenario.id === wanted) ?? null
}
