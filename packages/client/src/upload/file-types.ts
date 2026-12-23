import type { MediaKind } from '../types'

/**
 * Types de fichiers que SurgeMedia sait recevoir (miroir de `apps/core/shared/utils/media.ts`, recoupé par
 * les tests de contrat) : extension canonique, genre, format converti après l'envoi (MKV, AVI…, lus par
 * leur rendu H.264 quand le traitement des vidéos est actif). Sert à nommer les types acceptés dans les
 * messages et à deviner le genre d'un fichier avant d'avoir les règles du serveur. Sons (serveur 0.2.0) : MP3,
 * M4A, Ogg (Opus, Vorbis, FLAC), WebM, WAV et FLAC.
 */
export const UPLOAD_FILE_TYPES: Readonly<Record<string, { extension: string, kind: MediaKind, converted: boolean }>> = {
  'image/jpeg': { extension: 'jpg', kind: 'image', converted: false },
  'image/png': { extension: 'png', kind: 'image', converted: false },
  'image/webp': { extension: 'webp', kind: 'image', converted: false },
  'image/avif': { extension: 'avif', kind: 'image', converted: false },
  'image/gif': { extension: 'gif', kind: 'image', converted: false },
  'video/mp4': { extension: 'mp4', kind: 'video', converted: false },
  'video/webm': { extension: 'webm', kind: 'video', converted: false },
  'video/quicktime': { extension: 'mov', kind: 'video', converted: false },
  'video/x-matroska': { extension: 'mkv', kind: 'video', converted: true },
  'video/x-msvideo': { extension: 'avi', kind: 'video', converted: true },
  'video/3gpp': { extension: '3gp', kind: 'video', converted: true },
  'video/3gpp2': { extension: '3g2', kind: 'video', converted: true },
  'video/mp2t': { extension: 'ts', kind: 'video', converted: true },
  'video/ogg': { extension: 'ogv', kind: 'video', converted: true },
  'video/x-ms-wmv': { extension: 'wmv', kind: 'video', converted: true },
  'audio/mpeg': { extension: 'mp3', kind: 'audio', converted: false },
  'audio/mp4': { extension: 'm4a', kind: 'audio', converted: false },
  'audio/ogg': { extension: 'ogg', kind: 'audio', converted: false },
  'audio/webm': { extension: 'webm', kind: 'audio', converted: false },
  'audio/wav': { extension: 'wav', kind: 'audio', converted: false },
  'audio/flac': { extension: 'flac', kind: 'audio', converted: false },
  'audio/aiff': { extension: 'aiff', kind: 'audio', converted: true },
  'audio/x-ms-wma': { extension: 'wma', kind: 'audio', converted: true },
  'audio/amr': { extension: 'amr', kind: 'audio', converted: true },
  'audio/aac': { extension: 'aac', kind: 'audio', converted: true },
  'audio/x-caf': { extension: 'caf', kind: 'audio', converted: true },
  'audio/x-matroska': { extension: 'mka', kind: 'audio', converted: true },
  'audio/3gpp': { extension: '3gp', kind: 'audio', converted: true },
}

/**
 * Types annoncés par certains systèmes pour des formats acceptés (le serveur reconnaît le contenu, pas ce
 * type) : pris en compte par le pré-contrôle et l'attribut `accept` (repris de l'administration).
 */
export const FILE_TYPE_ALIASES: Readonly<Record<string, string>> = {
  'video/x-m4v': 'video/mp4',
  'image/jpg': 'image/jpeg',
  'video/vnd.dlna.mpeg-tts': 'video/mp2t',
  'video/avi': 'video/x-msvideo',
  'video/msvideo': 'video/x-msvideo',
  'video/x-ms-asf': 'video/x-ms-wmv',
  'audio/mp3': 'audio/mpeg',
  'audio/x-m4a': 'audio/mp4',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/vnd.wave': 'audio/wav',
  'audio/x-flac': 'audio/flac',
  'audio/opus': 'audio/ogg',
  'audio/x-aiff': 'audio/aiff',
  'audio/amr-wb': 'audio/amr',
  'audio/x-aac': 'audio/aac',
  'audio/aacp': 'audio/aac',
  'audio/vnd.dlna.adts': 'audio/aac',
  'audio/matroska': 'audio/x-matroska',
  'audio/3gpp2': 'audio/3gpp',
}

/** Extensions reconnues en plus de l'extension canonique d'un type (`.m4v`, `.jpeg`, `.mts` des caméscopes…). */
export const EXTENSION_ALIASES: Readonly<Record<string, readonly string[]>> = {
  'image/jpeg': ['jpeg', 'jpe'],
  'video/mp4': ['m4v'],
  'video/quicktime': ['qt'],
  'video/mp2t': ['mts', 'm2ts'],
  'audio/mp4': ['m4b'],
  'audio/ogg': ['opus', 'oga'],
  'audio/aiff': ['aif', 'aifc'],
  'audio/amr': ['awb'],
  'audio/3gpp': ['3ga'],
}

/**
 * Types qu'un type annoncé peut encore devenir une fois le contenu analysé par le serveur (miroir de
 * `possibleMimeTypes` du serveur, recoupé par les tests de contrat) : un MP4 ou un WebM sans image est un son, un M4A
 * avec une piste vidéo est une vidéo, un Ogg avec un flux Theora est une vidéo convertie, un fichier qui commence par
 * une balise ID3 peut être un FLAC ou un AAC brut, un MKV, un 3GP ou un WMV sans image est un son converti. Le sélecteur de fichiers annonce souvent `video/webm` pour un enregistrement
 * audio : le pré-contrôle et l'attribut `accept` en tiennent compte.
 */
export const RECLASSIFIABLE_TYPES: Readonly<Record<string, readonly string[]>> = {
  'video/mp4': ['audio/mp4'],
  'audio/mp4': ['video/mp4'],
  'video/webm': ['audio/webm'],
  'audio/ogg': ['video/ogg'],
  'audio/mpeg': ['audio/flac', 'audio/aac'],
  'video/x-matroska': ['audio/x-matroska'],
  'video/3gpp': ['audio/3gpp'],
  'video/3gpp2': ['audio/3gpp'],
  'video/x-ms-wmv': ['audio/x-ms-wma'],
}

/** Le type, puis ceux qu'il peut devenir après l'analyse du serveur. */
export function possibleTypes(mimeType: string): readonly string[] {
  return [mimeType, ...(Object.hasOwn(RECLASSIFIABLE_TYPES, mimeType) ? RECLASSIFIABLE_TYPES[mimeType]! : [])]
}

/** Extension d'un nom de fichier, en minuscules (sans le point) ; vide sans extension. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : ''
}

/** Extensions d'un type MIME : canonique puis alias. */
export function extensionsOf(mimeType: string): string[] {
  const known = UPLOAD_FILE_TYPES[mimeType]
  return known ? [known.extension, ...(EXTENSION_ALIASES[mimeType] ?? [])] : []
}

/** Nom lisible de types MIME (« JPG, PNG, MP4 ») : extensions canoniques en majuscules, dédoublonnées. */
export function typeLabels(mimeTypes: readonly string[]): string {
  const labels = mimeTypes.map(type => (UPLOAD_FILE_TYPES[type]?.extension ?? type).toUpperCase())
  return [...new Set(labels)].join(', ')
}
