import { createHash, randomBytes, randomInt } from 'node:crypto'

/**
 * Clés de stockage, toujours générées par le serveur :
 *  - jamais dérivées du nom envoyé par le client (pas de traversée de chemin, pas d'écrasement) ;
 *  - un segment aléatoire de 128 bits rend toute collision impossible ;
 *  - un remplacement produit une nouvelle clé (l'ancien fichier est supprimé ensuite).
 *
 *   originaux : originals/2026/09/Qx7…Kp.jpg   (répartis par mois : dossiers de taille raisonnable)
 *   dérivés   : variants/<mediaId>/v3-9f2c…e1.webp
 *   affiche, pistes, rendus d'une vidéo : variants/<mediaId>/<sorte>-Qx7…Kp.<ext> (ci-dessous)
 */
export function originalKey(extension: string, date = new Date()): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `originals/${date.getUTCFullYear()}/${month}/${randomBytes(16).toString('base64url')}.${extension}`
}

export function variantPrefix(mediaId: string): string {
  return `variants/${mediaId}/`
}

export function variantKey(mediaId: string, version: number, transformation: string, extension: string): string {
  const hash = createHash('sha256').update(transformation).digest('hex').slice(0, 16)
  return `${variantPrefix(mediaId)}v${version}-${hash}.${extension}`
}

/**
 * Fichiers associés à une vidéo (phase D2), rangés avec ses dérivés (supprimés avec eux à la purge), mais
 * hors des préfixes de version (« v3- ») : un remplacement du fichier vidéo les garde.
 *   affiche : variants/<mediaId>/poster-Qx7…Kp.jpg
 *   piste   : variants/<mediaId>/track-Qx7…Kp.vtt
 */
export function posterKey(mediaId: string): string {
  return `${variantPrefix(mediaId)}poster-${randomBytes(12).toString('base64url')}.jpg`
}

export function trackKey(mediaId: string): string {
  return `${variantPrefix(mediaId)}track-${randomBytes(12).toString('base64url')}.vtt`
}

/**
 * Rendu d'une vidéo produit par ffmpeg (phase D3, § 34) : variants/<mediaId>/rendition-h264-Qx7…Kp.mp4.
 * Hors des préfixes de version, comme l'affiche : un changement de version qui ne touche pas le fichier
 * (affiche, point d'intérêt) le garde ; il n'est supprimé que si le fichier change (nouvel original, purge).
 * `name` vient toujours du serveur (`RENDITION_NAMES`), jamais de la requête.
 */
export function renditionKey(mediaId: string, name: string, extension: string): string {
  return `${variantPrefix(mediaId)}rendition-${name}-${randomBytes(12).toString('base64url')}.${extension}`
}

/**
 * Dossier d'un paquet de streaming (phase D4) : variants/<mediaId>/hls-Qx7…Kp/ (`1080p.mp4`, `1080p.m3u8`,
 * `audio.mp4`…). Comme un rendu : hors des préfixes de version, supprimé quand le fichier change (dossier
 * entier) et à la purge (avec les dérivés). Noms des fichiers fixés par le serveur, jamais tirés de la requête.
 */
export function streamPrefix(mediaId: string): string {
  return `${variantPrefix(mediaId)}hls-${randomBytes(12).toString('base64url')}/`
}

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/**
 * Identifiant d'un média choisi avant sa création (envoi reprenable, ER12) : même forme que ceux de la base (« c »
 * puis 24 lettres minuscules ou chiffres, 124 bits aléatoires), pour qu'une fin d'envoi rejouée retrouve le média
 * déjà créé au lieu d'en créer un second.
 */
export function newMediaId(): string {
  return `c${Array.from({ length: 24 }, () => ID_ALPHABET[randomInt(ID_ALPHABET.length)]).join('')}`
}
