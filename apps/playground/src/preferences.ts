import { ref, watch } from 'vue'

/**
 * Thème de l'interface : système, clair ou sombre, gardé dans le navigateur (préférence du visiteur seulement).
 * La classe `.dark` (Tailwind) ou `.light` est toujours posée sur <html> : le thème facultatif des composants
 * (`@surge-media/client/style.css`) suit les mêmes classes. `public/theme-init.js` pose la première avant le
 * chargement de l'application (pas d'éclair blanc).
 */
export type ThemePreference = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'playground-theme'

function stored(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    if (value === 'light' || value === 'dark' || value === 'system') return value
  }
  catch {}
  return 'system'
}

export const theme = ref<ThemePreference>(stored())

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null

function apply() {
  const dark = theme.value === 'dark' || (theme.value === 'system' && Boolean(media?.matches))
  const root = document.documentElement
  root.classList.toggle('dark', dark)
  root.classList.toggle('light', !dark)
}

/** À appeler une fois au démarrage (main.ts). */
export function installTheme(): void {
  apply()
  media?.addEventListener('change', () => {
    if (theme.value === 'system') apply()
  })
  watch(theme, (value) => {
    apply()
    try {
      localStorage.setItem(STORAGE_KEY, value)
    }
    catch {}
  })
}
