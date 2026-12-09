// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import smImage from '../src/docs/sm-image'
import smPicture from '../src/docs/sm-picture'
import { changedProps } from '../src/docs/values'
import { formatHtml } from '../src/workbench/format-html'
import { formatLabel } from '../src/workbench/resources'
import { decodeQuery, encodeQuery } from '../src/workbench/url-state'

describe('état dans l\'adresse (PG11)', () => {
  it('relit ce qu\'il écrit, pour chaque exemple des fiches', () => {
    for (const doc of [smImage, smPicture]) {
      for (const example of doc.examples) {
        const props = changedProps(doc, { ...example.props })
        const query = encodeQuery(doc, { mediaId: 'cmabc123', props })
        expect(decodeQuery(doc, query), `${doc.name} ${example.id}`).toEqual({ mediaId: 'cmabc123', props })
      }
    }
  })

  it('ignore les valeurs refusées, inconnues ou par défaut', () => {
    const state = decodeQuery(smImage, {
      media: '../../etc',
      aspect: 'javascript:alert(1)',
      width: '99999',
      loading: 'lazy',
      sizes: '100vw',
      unknown: 'x',
      onLoad: 'alert(1)',
      fetchpriority: ['high', 'low'],
    })
    expect(state).toEqual({ mediaId: null, props: { sizes: '100vw', fetchpriority: 'high' } })
  })

  it('n\'écrit que le média et les props modifiées', () => {
    expect(encodeQuery(smImage, { mediaId: null, props: {} })).toEqual({})
    expect(encodeQuery(smPicture, { mediaId: 'cm1', props: { sources: [{ media: '(max-width: 640px)', aspect: '1' }] } }))
      .toEqual({ media: 'cm1', sources: '[{"media":"(max-width: 640px)","aspect":"1"}]' })
  })
})

describe('inspecteur (PG16)', () => {
  it('indente le HTML rendu, attributs sur plusieurs lignes au-delà de 80 caractères', () => {
    const html = '<picture class="sm-picture"><source type="image/avif" srcset="https://example.test/a-320.avif 320w, https://example.test/a-640.avif 640w" sizes="100vw"><img alt="Plage" src="https://example.test/a.jpg"></picture>'
    expect(formatHtml(html)).toBe([
      '<picture class="sm-picture">',
      '  <source',
      '    type="image/avif"',
      '    srcset="https://example.test/a-320.avif 320w, https://example.test/a-640.avif 640w"',
      '    sizes="100vw"',
      '  >',
      '  <img alt="Plage" src="https://example.test/a.jpg">',
      '</picture>',
    ].join('\n'))
  })

  it('n\'exécute rien et échappe le texte', () => {
    expect(formatHtml('<p title="a &quot;b&quot;">1 &lt; 2</p><script>alert(1)</script>'))
      .toBe('<p title="a &quot;b&quot;">1 &lt; 2</p>\n<script>alert(1)</script>')
  })

  it('nomme les formats servis', () => {
    expect(formatLabel('image/avif')).toBe('AVIF')
    expect(formatLabel('image/webp')).toBe('WEBP')
    expect(formatLabel(null)).toBeNull()
  })
})
