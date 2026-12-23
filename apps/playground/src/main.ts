import { createSurgeMedia } from '@surge-media/vue'
import { createApp } from 'vue'
import App from './App.vue'
import { config, configured } from './config'
import { fetchToken } from './data/clients'
import { locale } from './i18n'
import { installTheme } from './preferences'
import { createPlaygroundRouter } from './router'
// L'ordre des couches CSS est fixé par la première feuille lue.
import './styles/main.css'
import '@surge-media/vue/style.css'

/**
 * Playground (architecture-playground.md). Le plugin des composants de l'interface (accueil, recettes) lit les médias
 * publics avec la clé publique, comme un vrai site (PG3) ; sans elle, avec des jetons délégués de lecture. Chaque
 * atelier a son propre client dans l'iframe de l'aperçu. Les textes des composants suivent la langue de l'adresse.
 */
installTheme()
const router = createPlaygroundRouter()
const app = createApp(App)
app.use(router)
if (configured) {
  app.use(createSurgeMedia({
    baseUrl: config.baseUrl,
    projectId: config.projectId,
    ...(config.publishableKey ? { publishableKey: config.publishableKey } : { getToken: () => fetchToken('read') }),
    locale,
  }))
}
void router.isReady().then(() => app.mount('#app'))
