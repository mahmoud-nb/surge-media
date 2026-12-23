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
    /** Atelier : composant montré sans segment (`/fr/images` = `SmImage`), donc adresse canonique de la page. */
    defaultComponent?: string
  }
}

const workbench = () => import('./pages/ComponentPage.vue')

const pages: RouteRecordRaw[] = [
  { path: '', name: 'home', component: () => import('./pages/HomePage.vue'), meta: { description: 'app.description' } },
  { path: 'install', name: 'install', component: () => import('./pages/InstallPage.vue'), meta: { title: 'pages.install.title', description: 'pages.install.description' } },
  { path: 'frameworks', name: 'frameworks', component: () => import('./pages/FrameworksPage.vue'), meta: { title: 'pages.frameworks.title', description: 'pages.frameworks.description' } },
  // Ateliers : un composant par adresse, le premier de la page par défaut (`/fr/images/sm-picture`).
  { path: 'images/:component(sm-image|sm-picture)?', name: 'images', component: workbench, props: { page: 'images' }, meta: { title: 'pages.images.title', description: 'pages.images.description', defaultComponent: 'sm-image' } },
  { path: 'videos/:component(sm-video)?', name: 'videos', component: workbench, props: { page: 'videos' }, meta: { title: 'pages.videos.title', description: 'pages.videos.description', defaultComponent: 'sm-video' } },
  { path: 'audio/:component(sm-audio)?', name: 'audio', component: workbench, props: { page: 'audio' }, meta: { title: 'pages.audio.title', description: 'pages.audio.description', defaultComponent: 'sm-audio' } },
  { path: 'media/:component(sm-media|sm-thumbnail|sm-processing-status)?', name: 'media', component: workbench, props: { page: 'media' }, meta: { title: 'pages.media.title', description: 'pages.media.description', defaultComponent: 'sm-media' } },
  { path: 'browse/:component(sm-gallery|sm-lightbox|sm-media-browser|sm-media-picker|sm-media-field)?', name: 'browse', component: workbench, props: { page: 'browse' }, meta: { title: 'pages.browse.title', description: 'pages.browse.description', defaultComponent: 'sm-gallery' } },
  { path: 'upload/:component(sm-uploader)?', name: 'upload', component: workbench, props: { page: 'upload' }, meta: { title: 'pages.upload.title', description: 'pages.upload.description', defaultComponent: 'sm-uploader' } },
  { path: 'recipes/private', name: 'private', component: () => import('./pages/PrivatePage.vue'), meta: { title: 'pages.private.title', description: 'pages.private.description' } },
  { path: 'recipes/product-form', name: 'product-form', component: () => import('./pages/ProductFormPage.vue'), meta: { title: 'pages.productForm.title', description: 'pages.productForm.description' } },
  { path: 'recipes/publishable-key', name: 'publishable-key', component: () => import('./pages/PublicPage.vue'), meta: { title: 'pages.publishableKey.title', description: 'pages.publishableKey.description' } },
  { path: 'recipes/fallbacks', name: 'fallbacks', component: () => import('./pages/FallbacksPage.vue'), meta: { title: 'pages.fallbacks.title', description: 'pages.fallbacks.description' } },
  { path: 'recipes/focal-point', name: 'focal-point', component: () => import('./pages/FocalPointPage.vue'), meta: { title: 'pages.focalPoint.title', description: 'pages.focalPoint.description' } },
  { path: 'recipes/placeholders', name: 'placeholders', component: () => import('./pages/PlaceholdersPage.vue'), meta: { title: 'pages.placeholders.title', description: 'pages.placeholders.description' } },
  { path: 'recipes/art-direction', name: 'art-direction', component: () => import('./pages/ArtDirectionPage.vue'), meta: { title: 'pages.artDirection.title', description: 'pages.artDirection.description' } },
  { path: 'tools/url-builder', name: 'url-builder', component: () => import('./pages/UrlBuilderPage.vue'), meta: { title: 'pages.urlBuilder.title', description: 'pages.urlBuilder.description' } },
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
