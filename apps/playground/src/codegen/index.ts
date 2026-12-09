import { clientTarget } from './client'
import type { CodeTarget } from './types'
import { vueTarget } from './vue'

/** Onglets du code, dans l'ordre (PG9) : React et Svelte visibles, « Bientôt », sans code inventé. */
export const CODE_TARGETS: readonly CodeTarget[] = [
  clientTarget,
  vueTarget,
  { id: 'react', label: 'React', status: 'soon' },
  { id: 'svelte', label: 'Svelte', status: 'soon' },
]

export type { CodeBlock, CodeContext, CodeLanguage, CodeTarget, GeneratedCode } from './types'
