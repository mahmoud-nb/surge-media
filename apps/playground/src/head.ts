import { ref, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import { config } from './config'
import { LOCALES, t, useI18n } from './i18n'
import { defaultUrl, pageUrl } from './seo'

/** Balise `<meta>` par `name` ou par `property` (Open Graph) ; `null` la retire. */
function setMeta(attribute: 'name' | 'property', key: string, content: string | null) {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`)
  if (content === null) {
    element?.remove()
    return
  }
  if (!element) {
    element = document.createElement('meta')
    element.setAttribute(attribute, key)
    document.head.append(element)
  }
  element.content = content
}

function setLinks(links: { rel: string, href: string, hreflang?: string }[]) {
  for (const old of document.head.querySelectorAll('link[data-playground]')) old.remove()
  for (const { rel, href, hreflang } of links) {
    const element = document.createElement('link')
    element.rel = rel
    element.href = href
    if (hreflang) element.hreflang = hreflang
    element.dataset.playground = ''
    document.head.append(element)
  }
}

/** Précision du titre posée par la page (le composant de l'atelier : « SmPicture · Images »). */
export const pageDetail = ref<string | null>(null)

/** Code Open Graph de la langue (`fr_FR`, `en_US`). */
const OG_LOCALES = { fr: 'fr_FR', en: 'en_US' } as const

/**
 * Métadonnées de la page courante : titre, description, langue du document ; en démo, l'adresse canonique, les
 * versions dans les autres langues (`hreflang`, `x-default` = l'adresse sans langue, qui redirige) et Open Graph
 * (PG15). La page 404 demande `noindex`. Renvoie le titre (annonce du changement de page).
 */
export function usePageHead(): () => string {
  const route = useRoute()
  const { locale } = useI18n()
  const title = () => {
    const base = route.meta.title ? t(route.meta.title) : t('app.title')
    return pageDetail.value && route.meta.title ? `${pageDetail.value} · ${base}` : base
  }

  watchEffect(() => {
    const pageTitle = title()
    const documentTitle = route.meta.title ? `${pageTitle} · ${t('app.title')}` : pageTitle
    const description = t(route.meta.description ?? 'app.description')
    document.title = documentTitle
    document.documentElement.lang = locale.value
    setMeta('name', 'description', description)
    // Adresse inconnue : la page 404 est servie avec le statut 200 (application d'une page), d'où `noindex`.
    setMeta('name', 'robots', route.name === 'not-found' ? 'noindex' : null)
    if (!config.siteUrl) return
    // Chemin sans la langue ni la requête ; le premier composant d'un atelier est à l'adresse de sa page.
    const rest = route.path.replace(/^\/(fr|en)(?=\/|$)/, '').replace(/^\//, '').replace(/\/$/, '')
    const path = route.params.component && route.params.component === route.meta.defaultComponent
      ? rest.replace(/\/[^/]+$/, '')
      : rest
    const canonical = pageUrl(config.siteUrl, locale.value, path)
    setLinks([
      { rel: 'canonical', href: canonical },
      ...LOCALES.map(code => ({ rel: 'alternate', hreflang: code, href: pageUrl(config.siteUrl, code, path) })),
      { rel: 'alternate', hreflang: 'x-default', href: defaultUrl(config.siteUrl, path) },
    ])
    setMeta('property', 'og:title', documentTitle)
    setMeta('property', 'og:description', description)
    setMeta('property', 'og:url', canonical)
    setMeta('property', 'og:locale', OG_LOCALES[locale.value])
  })
  return title
}
