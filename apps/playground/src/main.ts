import { createSurgeMedia } from '@surge-media/vue'
import { createApp } from 'vue'
import '@surge-media/vue/style.css'
import App from './App.vue'
import { config, configured } from './config'
import { fetchToken } from './data/clients'
import { locale } from './i18n'
import { installTheme } from './preferences'
import { createPlaygroundRouter } from './router'
import './styles/main.css'

/**
 * Playground (architecture-playground.md). Le plugin des composants reçoit des jetons délégués de lecture
 * (`POST /api/token`) : il sert les pages de scénarios d'E1 et E2, en attendant l'atelier (PG-2), où chaque page
 * aura l'identifiant d'un vrai site (PG3). Les textes des composants suivent la langue de l'adresse.
 */
installTheme()
const router = createPlaygroundRouter()
const app = createApp(App)
app.use(router)
if (configured) {
  app.use(createSurgeMedia({
    baseUrl: config.baseUrl,
    projectId: config.projectId,
    getToken: () => fetchToken('read'),
    locale,
  }))
}
void router.isReady().then(() => app.mount('#app'))
