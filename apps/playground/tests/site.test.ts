import { describe, expect, it } from 'vitest'
import { PAGE_COMPONENTS } from '../src/docs'
import { routes } from '../src/router'
import { defaultUrl, INDEXED_PATHS, pageUrl, robotsTxt, sitemapXml } from '../src/seo'

const SITE = 'https://playground.usesurgemedia.com'

/** Pages attendues d'après les routes : pages simples, et un atelier par composant (le premier sans segment). */
function expectedPaths(): string[] {
  const shell = routes.find(route => route.path === '/:locale(fr|en)')
  const paths: string[] = []
  for (const child of shell?.children ?? []) {
    if (child.name === 'not-found') continue
    const workbench = /^(\w+)\/:component\(/.exec(child.path)
    if (!workbench) {
      paths.push(child.path)
      continue
    }
    const page = workbench[1] as keyof typeof PAGE_COMPONENTS
    const [first, ...others] = PAGE_COMPONENTS[page]
    expect(child.meta?.defaultComponent, `composant par défaut de ${page}`).toBe(first)
    paths.push(page, ...others.map(slug => `${page}/${slug}`))
  }
  return paths
}

describe('référencement (PG15)', () => {
  it('les pages indexées suivent les routes et les ateliers', () => {
    expect([...INDEXED_PATHS].sort()).toEqual(expectedPaths().sort())
  })

  it('adresses par langue et sans langue', () => {
    expect(pageUrl(`${SITE}/`, 'fr', '')).toBe(`${SITE}/fr`)
    expect(pageUrl(SITE, 'en', 'images/sm-picture')).toBe(`${SITE}/en/images/sm-picture`)
    expect(defaultUrl(SITE, '')).toBe(`${SITE}/`)
    expect(defaultUrl(SITE, 'install')).toBe(`${SITE}/install`)
  })

  it('sitemap.xml : chaque page dans chaque langue, avec ses versions', () => {
    const xml = sitemapXml(SITE)
    expect(xml.match(/<url>/g)).toHaveLength(INDEXED_PATHS.length * 2)
    expect(xml).toContain(`<loc>${SITE}/fr/tools/url-builder</loc>`)
    expect(xml).toContain(`<loc>${SITE}/en</loc>`)
    expect(xml).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${SITE}/recipes/private"/>`)
    expect(xml).not.toContain('not-found')
  })

  it('robots.txt : tout permis sauf l’API, avec le sitemap', () => {
    const robots = robotsTxt(`${SITE}/`)
    expect(robots).toContain('Allow: /')
    expect(robots).toContain('Disallow: /api/')
    expect(robots).not.toContain('preview.html')
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`)
  })
})
