import type { HighlighterCore, ThemedToken } from 'shiki/core'
import type { CodeLanguage } from './types'

/**
 * Coloration du code (PG6) : Shiki chargé à la demande (cœur fin + moteur d'expressions régulières JavaScript,
 * sans WebAssembly), thème `css-variables` branché sur les jetons `--shiki-*` de main.css. Rend des jetons, pas
 * du HTML : le bloc de code les affiche sans `v-html`.
 */
const GRAMMARS: Record<CodeLanguage, { id: string, load: () => Promise<unknown> }> = {
  ts: { id: 'typescript', load: () => import('shiki/langs/typescript.mjs') },
  tsx: { id: 'tsx', load: () => import('shiki/langs/tsx.mjs') },
  vue: { id: 'vue', load: () => import('shiki/langs/vue.mjs') },
  astro: { id: 'astro', load: () => import('shiki/langs/astro.mjs') },
  html: { id: 'html', load: () => import('shiki/langs/html.mjs') },
  bash: { id: 'bash', load: () => import('shiki/langs/bash.mjs') },
  json: { id: 'json', load: () => import('shiki/langs/json.mjs') },
  css: { id: 'css', load: () => import('shiki/langs/css.mjs') },
}

let highlighter: Promise<HighlighterCore> | null = null

function loadHighlighter(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createCssVariablesTheme, createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
    ])
    return createHighlighterCore({
      themes: [createCssVariablesTheme({ name: 'css-variables', variablePrefix: '--shiki-', fontStyle: true })],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    })
  })()
  return highlighter
}

export type CodeToken = Pick<ThemedToken, 'content' | 'color' | 'fontStyle'>

/** Lignes de jetons colorés ; en cas d'échec (réseau), le texte brut reste affiché par l'appelant. */
export async function tokenize(code: string, language: CodeLanguage): Promise<CodeToken[][]> {
  const shiki = await loadHighlighter()
  const grammar = GRAMMARS[language]
  if (!shiki.getLoadedLanguages().includes(grammar.id)) {
    await shiki.loadLanguage(await grammar.load() as Parameters<HighlighterCore['loadLanguage']>[0])
  }
  return shiki.codeToTokens(code, { lang: grammar.id, theme: 'css-variables' }).tokens
}
