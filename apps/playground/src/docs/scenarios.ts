import type { Media, MediaProcessing } from '@surge-media/client'
import type { ScenarioDoc } from './schema'

/**
 * Scénarios simulés (§ 6.3) : le média choisi, modifié dans le navigateur. Rien n'est envoyé au serveur ; une
 * adresse « introuvable » vise un identifiant qui n'existe pas (404 du serveur, puis repli du composant).
 */
const MISSING_ID = 'zzzzzzzzzzmissing'

function missing(url: string, media: Media): string {
  return url.replace(`/m/${media.id}/`, `/m/${MISSING_ID}/`)
}

function processing(status: MediaProcessing['status'], extra: Partial<MediaProcessing> = {}): MediaProcessing {
  return { status, progress: null, error: null, updatedAt: '2026-01-01T00:00:00.000Z', ...extra }
}

/** Vidéo ou son sans source lisible : seuls restent l'affiche (ou la pochette) et l'état du traitement. */
function withoutSources(media: Media, state: MediaProcessing): Media {
  return { ...media, sources: [], streaming: null, processing: state }
}

export const DERIVED_MISSING: ScenarioDoc = {
  id: 'derived-missing',
  title: { fr: 'Dérivé introuvable (repli sur l\'original)', en: 'Derivative not found (falls back to the original)' },
  apply: media => ({ ...media, urlTemplate: media.urlTemplate && missing(media.urlTemplate, media) }),
}

export const ALL_MISSING: ScenarioDoc = {
  id: 'all-missing',
  title: { fr: 'Dérivé et original introuvables', en: 'Derivative and original not found' },
  apply: media => ({ ...media, url: missing(media.url, media), urlTemplate: media.urlTemplate && missing(media.urlTemplate, media) }),
}

export const VIDEO_PENDING: ScenarioDoc = {
  id: 'pending',
  title: { fr: 'Vidéo en attente de traitement', en: 'Video waiting for processing' },
  apply: media => withoutSources(media, processing('pending')),
  props: { watch: false },
}

export const VIDEO_PROCESSING: ScenarioDoc = {
  id: 'processing',
  title: { fr: 'Vidéo en cours de réencodage (42 %)', en: 'Video being re-encoded (42%)' },
  apply: media => withoutSources(media, processing('processing', { progress: 0.42 })),
  props: { watch: false },
}

export const VIDEO_FAILED: ScenarioDoc = {
  id: 'failed',
  title: { fr: 'Traitement échoué', en: 'Processing failed' },
  apply: media => withoutSources(media, processing('failed', { error: 'CONVERSION_FAILED' })),
}

export const AUDIO_PENDING: ScenarioDoc = {
  id: 'pending',
  title: { fr: 'Son en attente de conversion', en: 'Audio waiting for conversion' },
  apply: media => withoutSources(media, processing('pending')),
  props: { watch: false },
}

export const AUDIO_FAILED: ScenarioDoc = {
  id: 'failed',
  title: { fr: 'Conversion échouée', en: 'Conversion failed' },
  apply: media => withoutSources(media, processing('failed', { error: 'NO_AUDIO_TRACK' })),
}

export const NO_POSTER: ScenarioDoc = {
  id: 'no-poster',
  title: { fr: 'Sans affiche ni pochette', en: 'No poster or cover' },
  apply: media => ({ ...media, poster: null }),
}

export const NO_TEXT_TRACKS: ScenarioDoc = {
  id: 'no-tracks',
  title: { fr: 'Sans piste de texte', en: 'No text track' },
  apply: media => ({ ...media, textTracks: [] }),
}

export const UNPLAYABLE: ScenarioDoc = {
  id: 'unplayable',
  title: { fr: 'Aucune source lisible', en: 'No playable source' },
  apply: media => ({
    ...media,
    url: missing(media.url, media),
    sources: media.sources.map(source => ({ ...source, url: missing(source.url, media) })),
    streaming: null,
  }),
}

export const IMAGE_SCENARIOS = [DERIVED_MISSING, ALL_MISSING] as const
export const VIDEO_SCENARIOS = [VIDEO_PENDING, VIDEO_PROCESSING, VIDEO_FAILED, NO_POSTER, NO_TEXT_TRACKS, UNPLAYABLE] as const
export const AUDIO_SCENARIOS = [AUDIO_PENDING, AUDIO_FAILED, NO_POSTER, NO_TEXT_TRACKS, UNPLAYABLE] as const

/** États de \`SmProcessingStatus\`, appliqués à la vidéo choisie. */
export const STATUS_SCENARIOS: readonly ScenarioDoc[] = [
  VIDEO_PENDING,
  VIDEO_PROCESSING,
  {
    id: 'ready',
    title: { fr: 'Vidéo prête', en: 'Video ready' },
    apply: media => ({ ...media, processing: processing('ready') }),
  },
  VIDEO_FAILED,
  {
    id: 'too-long',
    title: { fr: 'Échec : vidéo trop longue', en: 'Failed: video too long' },
    apply: media => withoutSources(media, processing('failed', { error: 'TOO_LONG' })),
  },
]
