import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { isLocale, locale, preferredLocale, type MessageKey } from './i18n'

/**
 * Adresses du playground : la langue en premier segment (`/fr/images`, `/en/images`), `/` redirigé vers la langue
 * du visiteur (architecture-playground.md, § 14, question 1). Les pages sont chargées à la demande.
 */
declare module 'vue-router' {
  interface RouteMeta {
    /** Titre de la page (onglet, annonce) ; sa description pour les moteurs de recherche. */
    title?: MessageKey
    description?: MessageKey
  }
}

const pages: RouteRecordRaw[] = [
  { path: '', name: 'home', component: () => import('./pages/HomePage.vue'), meta: { description: 'app.description' } },
  // Atelier (PG-2) : un composant par adresse, le premier de la page par défaut.
  { path: 'images/:component(sm-image|sm-picture)?', name: 'images', component: () => import('./pages/ComponentPage.vue'), props: { page: 'images' }, meta: { title: 'pages.images.title', description: 'pages.images.description' } },
  { path: 'videos', name: 'videos', component: () => import('./pages/VideosPage.vue'), meta: { title: 'pages.videos.title', description: 'pages.videos.description' } },
  { path: 'audio', name: 'audio', component: () => import('./pages/AudioPage.vue'), meta: { title: 'pages.audio.title', description: 'pages.audio.description' } },
  { path: 'upload', name: 'upload', component: () => import('./pages/UploadPage.vue'), meta: { title: 'pages.upload.title', description: 'pages.upload.description' } },
  { path: 'recipes/private', name: 'private', component: () => import('./pages/PrivatePage.vue'), meta: { title: 'pages.private.title', description: 'pages.private.description' } },
  { path: 'recipes/publishable-key', name: 'publishable-key', component: () => import('./pages/PublicPage.vue'), meta: { title: 'pages.publishableKey.title', description: 'pages.publishableKey.description' } },
  { path: 'recipes/fallbacks', name: 'fallbacks', component: () => import('./pages/FallbacksPage.vue'), meta: { title: 'pages.fallbacks.title', description: 'pages.fallbacks.description' } },
  { path: ':pathMatch(.*)*', name: 'not-found', component: () => import('./pages/NotFoundPage.vue'), meta: { title: 'notFound.title' } },
]

export const routes: RouteRecordRaw[] = [
  { path: '/', redirect: () => `/${preferredLocale()}` },
  { path: '/:locale(fr|en)', component: () => import('./layouts/ShellLayout.vue'), children: pages },
  // Adresse sans langue (`/images`) : même page dans la langue du visiteur.
  { path: '/:pathMatch(.*)*', redirect: to => `/${preferredLocale()}${to.fullPath}` },
]

export function createPlaygroundRouter() {
  const router = createRouter({
    history: createWebHistory(),
    routes,
    // Même page, seule l'adresse de l'état change (props de l'atelier) : la position reste.
    scrollBehavior: (to, from, saved) => saved ?? (to.path === from.path && to.hash === from.hash ? false : to.hash ? { el: to.hash } : { top: 0 }),
  })
  // La langue suit l'adresse avant le rendu de la page (titres, textes, composants).
  router.beforeEach((to) => {
    if (isLocale(to.params.locale)) locale.value = to.params.locale
  })
  return router
}
