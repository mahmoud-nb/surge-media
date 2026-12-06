import type { MetadataKeepList } from '../video/prepare'

/**
 * Liste de ce qui est conservé à la préparation d'un son (.claude/architecture-audio.md § 7.2, DA5) : titre,
 * artiste, album, artiste de l'album, numéros de piste et de disque, genre, description, commentaire, droits
 * d'auteur, chapitres, données techniques de lecture. Tout le reste des métadonnées descriptives est retiré
 * (dates, encodeur et logiciel déclarés à part, appareil, lieu, propriétaire et identifiants d'achat, notes,
 * paroles, données privées, adresses, champs libres, images). Même règle que pour la vidéo (D2) : on liste ce
 * qui reste, une liste de ce qui part en oublierait toujours.
 */

/** Trames ID3v2 conservées (identifiants v2.3 / v2.4). */
export const ID3_KEPT: ReadonlySet<string> = new Set([
  'TIT2', // titre
  'TIT3', // sous-titre, description
  'TDES', // description (podcasts)
  'TPE1', // artiste
  'TPE2', // artiste de l'album
  'TALB', // album
  'TRCK', // piste
  'TPOS', // disque
  'TCON', // genre
  'COMM', // commentaire (dont iTunSMPB : enchaînement sans blanc)
  'TCOP', // droits d'auteur
  'CHAP', // chapitre
  'CTOC', // table des chapitres
])

/** Sous-trames conservées dans un chapitre (`CHAP`, `CTOC`) : titre et description. Images et adresses retirées. */
export const ID3_CHAPTER_KEPT: ReadonlySet<string> = new Set(['TIT2', 'TIT3'])

/** Identifiants ID3v2.2 (trois lettres) des trames conservées → identifiants v2.4. */
export const ID3V22_NAMES: Readonly<Record<string, string>> = {
  TT2: 'TIT2',
  TT3: 'TIT3',
  TP1: 'TPE1',
  TP2: 'TPE2',
  TAL: 'TALB',
  TRK: 'TRCK',
  TPA: 'TPOS',
  TCO: 'TCON',
  COM: 'COMM',
  TCR: 'TCOP',
}

/** Champs des commentaires Vorbis conservés (Ogg, FLAC), comparés en majuscules ; chapitres `CHAPTERxxx[NAME]`. */
const VORBIS_KEPT = new Set([
  'TITLE',
  'ARTIST',
  'ALBUM',
  'ALBUMARTIST',
  'ALBUM ARTIST',
  'TRACKNUMBER',
  'TRACKTOTAL',
  'TOTALTRACKS',
  'DISCNUMBER',
  'DISCTOTAL',
  'TOTALDISCS',
  'GENRE',
  'DESCRIPTION',
  'COMMENT',
  'COPYRIGHT',
])

export function keepVorbisField(name: string): boolean {
  const upper = name.toUpperCase()
  return VORBIS_KEPT.has(upper) || /^CHAPTER\d{3}(?:NAME)?$/.test(upper)
}

/** Éléments iTunes (`ilst`) conservés. */
const ILST_AUDIO_KEPT = new Set([
  '©nam', // titre
  '©ART', // artiste
  'aART', // artiste de l'album
  '©alb', // album
  'trkn', // piste
  'disk', // disque
  '©gen', // genre (texte)
  'gnre', // genre (code ID3)
  'desc', // description
  '©des',
  'ldes', // description longue
  '©cmt', // commentaire
  'cprt', // droits d'auteur
])

/** Éléments libres iTunes (`----`) conservés, d'après leur nom : données d'enchaînement sans blanc. */
const ITUNES_FREEFORM_KEPT = new Set(['iTunSMPB'])

/** Nom d'un élément libre iTunes (boîte `name` : version et drapeaux, puis le nom), ou null. */
export function freeformName(payload: Buffer): string | null {
  for (let offset = 0; offset + 8 <= payload.length;) {
    const size = payload.readUInt32BE(offset)
    if (size < 8 || offset + size > payload.length) return null
    if (payload.toString('latin1', offset + 4, offset + 8) === 'name' && size >= 12) return payload.toString('utf8', offset + 12, offset + size)
    offset += size
  }
  return null
}

/** `udta` d'un M4A : chapitres Nero (`chpl`) et textes éditoriaux, comme pour la vidéo. */
const UDTA_AUDIO_KEPT = new Set(['name', 'chpl', '©nam', '©des', '©cmt', 'cprt', '©cpy', 'titl', 'dscp'])

/** Clés QuickTime (`mdta`) conservées : titre, description, commentaire, droits d'auteur, artiste, album. */
const MDTA_AUDIO_KEPT = new Set([
  'com.apple.quicktime.title',
  'com.apple.quicktime.description',
  'com.apple.quicktime.comment',
  'com.apple.quicktime.copyright',
  'com.apple.quicktime.artist',
  'com.apple.quicktime.album',
  'com.apple.quicktime.genre',
])

export const AUDIO_KEEP_LIST: MetadataKeepList = {
  udta: UDTA_AUDIO_KEPT,
  ilst: (type, payload) => ILST_AUDIO_KEPT.has(type) || (type === '----' && ITUNES_FREEFORM_KEPT.has(freeformName(payload) ?? '')),
  mdta: MDTA_AUDIO_KEPT,
}
