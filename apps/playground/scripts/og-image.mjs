/**
 * Image de partage du playground (public/og.png, 1200 × 630) à partir de scripts/og-image.svg, comme celle du site
 * (apps/website/scripts/og-image.mjs, dont on reprend sharp : pas de dépendance de plus ici). À relancer après une
 * modification du SVG : `pnpm --filter @surge-media/playground og-image`. Les textes utilisent les polices de la
 * machine (Inter si elle est installée, sinon Segoe UI ou Arial).
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const sharp = createRequire(new URL('../../website/package.json', import.meta.url))('sharp')
const source = fileURLToPath(new URL('./og-image.svg', import.meta.url))
const target = fileURLToPath(new URL('../public/og.png', import.meta.url))

await sharp(source).png({ compressionLevel: 9 }).toFile(target)
console.log('public/og.png écrit')
