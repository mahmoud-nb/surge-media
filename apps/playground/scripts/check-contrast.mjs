/**
 * Vérifie les contrastes WCAG 2.2 AA des jetons du playground (src/styles/main.css), en thème clair (:root)
 * et sombre (.dark) — même méthode que `apps/core/scripts/check-contrast.ts`.
 *
 *   pnpm a11y:contrast
 *
 * Texte : 4.5:1 minimum (1.4.3). Bordures de champs et contour de focus : 3:1 (1.4.11).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(import.meta.dirname, '../src/styles/main.css'), 'utf8')

function readTokens(selector) {
  const block = new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1]
  if (!block) throw new Error(`Bloc ${selector} introuvable dans main.css`)
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, name, value]) => [name, value]))
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function ratio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/** [premier plan, arrière-plan, ratio minimal] */
const BACKGROUNDS = ['background', 'surface', 'surface-raised', 'muted']
const PAIRS = [
  ...BACKGROUNDS.flatMap(bg => [
    ['foreground', bg, 4.5],
    ['muted-foreground', bg, 4.5],
    ['primary', bg, 4.5],
    ['accent-2', bg, 4.5],
    ['input', bg, 3],
    ['ring', bg, 3],
  ]),
  ['primary', 'primary-soft', 4.5],
  ['foreground', 'primary-soft', 4.5],
  ['primary-foreground', 'primary', 4.5],
  ['primary-foreground', 'primary-hover', 4.5],
  ['destructive', 'surface', 4.5],
  ['destructive', 'destructive-soft', 4.5],
  ['foreground', 'destructive-soft', 4.5],
  ['success', 'surface', 4.5],
  ['success', 'success-soft', 4.5],
  ['foreground', 'success-soft', 4.5],
  ['warning', 'surface', 4.5],
  ['warning', 'warning-soft', 4.5],
  ['foreground', 'warning-soft', 4.5],
  // Code coloré (Shiki) sur le fond des blocs de code.
  ...['foreground', 'token-keyword', 'token-string', 'token-comment', 'token-function', 'token-constant', 'token-parameter', 'token-punctuation', 'token-link']
    .map(token => [`shiki-${token}`, 'background', 4.5]),
]

let failures = 0
for (const [theme, selector] of [['clair', ':root'], ['sombre', '.dark']]) {
  const tokens = readTokens(selector)
  for (const [fg, bg, min] of PAIRS) {
    const [a, b] = [tokens[fg], tokens[bg]]
    if (!a || !b) throw new Error(`Jeton manquant (${theme}) : --${a ? bg : fg}`)
    const value = ratio(a, b)
    if (value < min) {
      failures++
      console.error(`✖ ${theme} : --${fg} sur --${bg} = ${value.toFixed(2)}:1 (minimum ${min}:1)`)
    }
  }
}

if (failures > 0) {
  console.error(`\n${failures} contraste(s) insuffisant(s).`)
  process.exit(1)
}
console.log(`✔ Contrastes du playground conformes (${PAIRS.length} couples × 2 thèmes).`)
