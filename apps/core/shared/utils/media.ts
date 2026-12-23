/**
 * Types de médias, visibilités et codes d'erreur (partagés app / serveur).
 *
 * Ajouter un type de média (audio, document…) :
 *  1. déclarer ses types MIME dans ACCEPTED_MEDIA_TYPES et sa limite d'envoi par défaut ;
 *  2. reconnaître sa signature (server/lib/media/sniff.ts) ;
 *  3. écrire son gestionnaire côté serveur (server/lib/media/handlers/) et l'inscrire au registre.
 * Le schéma Prisma prévoit déjà le genre DOCUMENT. Vidéos : phase D (architecture-phase-d.md) ; audio :
 * architecture-audio.md, puis architecture-audio-a2.md (rendu AAC, formats convertis).
 */

export const MEDIA_KINDS = ['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT', 'OTHER'] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]

export const MEDIA_VISIBILITIES = ['PUBLIC', 'PRIVATE'] as const
export type MediaVisibility = (typeof MEDIA_VISIBILITIES)[number]

/**
 * Types acceptés par genre : type MIME (détecté d'après le contenu, jamais d'après le nom)
 * → extension canonique. SVG exclu (peut contenir du script). Vidéos (phase D1) : MP4, WebM et
 * QuickTime, stockées et servies telles qu'envoyées (MKV, AVI, 3GP, MPEG-TS… refusés : lecture
 * impossible ou aléatoire dans les navigateurs sans transcodage). Audio (A1) : MP3, M4A, Ogg (Opus, Vorbis,
 * FLAC), WebM, WAV et FLAC, servis tels qu'envoyés ; extension `ogg` pour tout Ogg audio, Opus compris.
 */
export const ACCEPTED_MEDIA_TYPES: Partial<Record<MediaKind, Readonly<Record<string, string>>>> = {
  IMAGE: {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/avif': 'avif',
    'image/gif': 'gif',
  },
  VIDEO: {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
  },
  AUDIO: {
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'audio/webm': 'webm',
    'audio/wav': 'wav',
    'audio/flac': 'flac',
  },
}

/** Tous les types acceptés par l'installation (traitement des vidéos inactif). */
export const ACCEPTED_MIME_TYPES: readonly string[] = Object.values(ACCEPTED_MEDIA_TYPES).flatMap(types => Object.keys(types ?? {}))

/**
 * Vidéos acceptées **seulement quand le traitement est actif** (phase D3, DD32) : type MIME → extension.
 * L'original est conservé (téléchargement) ; la lecture passe par le rendu H.264. FLV, MPEG-PS,
 * RealMedia restent refusés (rares, surface d'attaque inutile).
 */
export const CONVERTED_VIDEO_TYPES: Readonly<Record<string, string>> = {
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/3gpp': '3gp',
  'video/3gpp2': '3g2',
  'video/mp2t': 'ts',
  'video/ogg': 'ogv',
  'video/x-ms-wmv': 'wmv',
}

/**
 * Sons acceptés **seulement quand le traitement est actif** (.claude/architecture-audio-a2.md, DA17) : type MIME →
 * extension. Même règle que les vidéos converties : original conservé, lecture par le rendu AAC. MP2, DSD,
 * Monkey's Audio, WavPack et les fichiers protégés (DRM) restent refusés.
 */
export const CONVERTED_AUDIO_TYPES: Readonly<Record<string, string>> = {
  'audio/aiff': 'aiff',
  'audio/x-ms-wma': 'wma',
  'audio/amr': 'amr',
  'audio/aac': 'aac',
  'audio/x-caf': 'caf',
  'audio/x-matroska': 'mka',
  'audio/3gpp': '3gp',
}

/** Formats convertis après l'envoi, par genre. */
export const CONVERTED_MEDIA_TYPES: Partial<Record<MediaKind, Readonly<Record<string, string>>>> = {
  VIDEO: CONVERTED_VIDEO_TYPES,
  AUDIO: CONVERTED_AUDIO_TYPES,
}
export const CONVERTED_MIME_TYPES: readonly string[] = [...Object.keys(CONVERTED_VIDEO_TYPES), ...Object.keys(CONVERTED_AUDIO_TYPES)]

/** Types acceptés selon que le traitement des vidéos et des sons est actif ou non. */
export function acceptedMimeTypes(videoProcessingActive: boolean): readonly string[] {
  return videoProcessingActive ? [...ACCEPTED_MIME_TYPES, ...CONVERTED_MIME_TYPES] : ACCEPTED_MIME_TYPES
}

/**
 * Taille maximale stockable (octets) : `Media.size` est un entier 32 bits sous PostgreSQL et MySQL.
 * Au-delà, il faudra passer la colonne en BigInt (migration).
 */
export const MEDIA_SIZE_CEILING = 2_147_483_647

/**
 * Limites d'envoi par défaut, par genre (NUXT_MEDIA_MAX_UPLOAD_SIZE, NUXT_MEDIA_MAX_VIDEO_UPLOAD_SIZE,
 * NUXT_MEDIA_MAX_AUDIO_UPLOAD_SIZE). Audio égal aux vidéos : un MP4 ou un WebM n'est classé qu'après la
 * réception (`possibleMimeTypes`), sans refus tardif tant que les deux limites restent égales.
 */
export const DEFAULT_UPLOAD_SIZES: Readonly<Partial<Record<MediaKind, number>>> = {
  IMAGE: 25 * 1024 * 1024,
  VIDEO: 512 * 1024 * 1024,
  AUDIO: 512 * 1024 * 1024,
}

/** Limite d'envoi par genre activé. */
export type UploadSizes = Partial<Record<MediaKind, number>>

export const ENABLED_MEDIA_KINDS = Object.keys(ACCEPTED_MEDIA_TYPES) as MediaKind[]

/**
 * Genres qui ont une image d'affiche, source de leur aperçu et de leurs dérivés : la vidéo (image
 * représentative, phase D2) et le son (pochette, A1-2).
 */
export const POSTER_KINDS: readonly MediaKind[] = ['VIDEO', 'AUDIO']

export function hasPosterImage(kind: string): boolean {
  return (POSTER_KINDS as readonly string[]).includes(kind)
}

export function mediaKindForMime(mimeType: string): MediaKind | undefined {
  if (mimeType in CONVERTED_VIDEO_TYPES) return 'VIDEO'
  if (mimeType in CONVERTED_AUDIO_TYPES) return 'AUDIO'
  return ENABLED_MEDIA_KINDS.find(kind => mimeType in (ACCEPTED_MEDIA_TYPES[kind] ?? {}))
}

export function extensionForMime(mimeType: string): string | undefined {
  if (mimeType in CONVERTED_VIDEO_TYPES) return CONVERTED_VIDEO_TYPES[mimeType]
  if (mimeType in CONVERTED_AUDIO_TYPES) return CONVERTED_AUDIO_TYPES[mimeType]
  const kind = mediaKindForMime(mimeType)
  return kind ? ACCEPTED_MEDIA_TYPES[kind]?.[mimeType] : undefined
}

/**
 * Types qu'un type reconnu d'après les premiers octets peut encore devenir après l'analyse
 * (.claude/architecture-audio.md § 4.1) : un MP4 ou un WebM est une vidéo s'il porte une piste vidéo, sinon un
 * son (et un M4A avec une piste vidéo est une vidéo) ; un Ogg audio dont un flux Theora apparaît plus loin est
 * une vidéo convertie ; un fichier qui commence par une balise ID3 peut être un FLAC ou un AAC brut. Matroska,
 * 3GP et ASF : la signature ne dit pas s'il y a une image, un fichier sans piste vidéo est un son
 * (.claude/architecture-audio-a2.md, DA18). Le gestionnaire du genre tranche (`MediaTypeChange`) ; jamais vers un
 * autre type que ceux-ci.
 */
const RECLASSIFIABLE_TYPES: Readonly<Record<string, readonly string[]>> = {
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

/** Le type reconnu, puis ceux qu'il peut devenir après l'analyse (pure). */
export function possibleMimeTypes(mimeType: string): readonly string[] {
  const others = Object.hasOwn(RECLASSIFIABLE_TYPES, mimeType) ? RECLASSIFIABLE_TYPES[mimeType]! : []
  return [mimeType, ...others]
}

/** Durées proposées pour les liens temporaires vers un média privé (secondes). */
export const SIGNED_URL_DURATIONS = [3600, 86_400, 604_800] as const
export const SIGNED_URL_MAX_TTL = 604_800

/** Codes d'erreur métier renvoyés par l'API médias (`data.code`), traduits par l'interface. */
export const MEDIA_ERROR_CODES = [
  'NO_FILE', // aucun fichier dans la requête
  'MULTIPART_REQUIRED', // la requête n'est pas un envoi multipart/form-data
  'FILE_TOO_LARGE', // taille maximale dépassée (data.maxSize)
  'UNSUPPORTED_TYPE', // type détecté non accepté
  'UNREADABLE_FILE', // fichier corrompu ou illisible
  'DIMENSIONS_TOO_LARGE', // image trop grande (protection contre les « bombes de décompression »)
  'KIND_MISMATCH', // remplacement par un fichier d'un autre genre
  'VERSION_CONFLICT', // le fichier a été remplacé entre-temps
  'NOT_IN_TRASH', // suppression définitive d'un média qui n'est pas dans la corbeille
  'IN_TRASH', // action impossible sur un média dans la corbeille (lien, duplication, déplacement)
  'MEDIA_FORBIDDEN', // média privé sans autorisation
  'SIGNATURE_INVALID', // lien signé altéré ou obsolète
  'SIGNATURE_EXPIRED', // lien signé expiré
  'SERVER_BUSY', // file des traitements d'images pleine : réessayer dans quelques secondes (503)
  'UPLOAD_TIMEOUT', // envoi arrêté : aucune donnée reçue pendant 60 s (408, data.timeout en secondes)
  'INVALID_TRANSFORM', // transformation d'URL invalide, hors bornes ou zone hors de l'image (400)
  'TRANSFORM_QUOTA', // quota de dérivés de la version ou débit de nouvelles générations atteint (429)
  'TRANSFORM_NOT_ALLOWED', // transformation libre refusée par la politique de l'espace (403)
  'TRACK_NOT_FOUND', // piste de texte inconnue pour cette vidéo (404)
  'TRACK_LIMIT_REACHED', // nombre maximal de pistes de texte atteint pour cette vidéo (409)
  'INVALID_TEXT_TRACK', // fichier de sous-titres illisible (422, data.line, data.detail)
  'PROCESSING_DISABLED', // traitement des vidéos et des sons inactif (aucun mode, ou aucun processus de travail vu) (409)
  'PROCESSING_PENDING', // diffusion retenue tant qu'une piste de métadonnées n'est pas retirée (503, Retry-After)
  'SOURCE_REF_EXISTS', // envoi dont la référence d'origine existe déjà dans le projet (409, data.mediaId)
] as const
export type MediaErrorCode = (typeof MEDIA_ERROR_CODES)[number]

/**
 * Référence d'origine d'un média importé (`Media.sourceRef` ; .claude/architecture-import.md, IM6) :
 * ancien chemin, ancienne URL ou identifiant du système d'origine. VARCHAR(191) sous MySQL ; une
 * référence plus longue est remplacée par son empreinte par l'outil d'import.
 */
export const SOURCE_REF_MAX_LENGTH = 191

/**
 * Référence d'origine telle qu'elle est enregistrée et comparée : espaces de bord retirés, forme NFC.
 * null : vide, trop longue, ou avec un caractère de contrôle (jamais tronquée : deux références
 * distinctes ne doivent pas se confondre).
 */
export function normalizeSourceRef(value: string): string | null {
  const ref = value.normalize('NFC').trim()
  if (ref.length === 0 || ref.length > SOURCE_REF_MAX_LENGTH || /\p{Cc}/u.test(ref)) return null
  return ref
}

/** Empreinte SHA-256 d'un fichier, en hexadécimal minuscule (`Media.checksum`). */
export const CHECKSUM_PATTERN = /^[a-f0-9]{64}$/
