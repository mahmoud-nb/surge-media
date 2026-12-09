import { ref, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import { config } from './config'
import { LOCALES, t, useI18n } from './i18n'

function setMeta(name: string, content: string) {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (!element) {
    element = document.createElement('meta')
    element.name = name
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

/**
 * Métadonnées de la page courante : titre, description, langue du document, et en démo l'adresse canonique et
 * les versions dans les autres langues (`hreflang`, PG15). Renvoie le titre (annonce du changement de page).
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
    document.title = route.meta.title ? `${pageTitle} · ${t('app.title')}` : pageTitle
    document.documentElement.lang = locale.value
    setMeta('description', t(route.meta.description ?? 'app.description'))
    if (!config.siteUrl) return
    const site = config.siteUrl.replace(/\/$/, '')
    const rest = route.fullPath.replace(/^\/(fr|en)(?=\/|$)/, '').split(/[?#]/)[0]
    setLinks([
      { rel: 'canonical', href: `${site}/${locale.value}${rest}` },
      ...LOCALES.map(code => ({ rel: 'alternate', hreflang: code, href: `${site}/${code}${rest}` })),
      { rel: 'alternate', hreflang: 'x-default', href: `${site}/` },
    ])
  })
  return title
}
