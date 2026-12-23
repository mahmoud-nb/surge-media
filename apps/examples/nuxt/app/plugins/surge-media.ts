import { createSurgeMedia } from '@surge-media/vue'

/**
 * Composants SurgeMedia (un plugin par requête côté serveur). Ni adresse ni clé : la page reçoit des médias déjà lus par
 * le serveur, les composants n'appellent donc jamais l'API depuis le navigateur.
 */
export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.use(createSurgeMedia({ locale: 'en' }))
})
