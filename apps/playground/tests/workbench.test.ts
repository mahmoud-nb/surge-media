// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { DOCS } from '../src/docs'
import smImage from '../src/docs/sm-image'
import smPicture from '../src/docs/sm-picture'
import smProcessingStatus from '../src/docs/sm-processing-status'
import smVideo from '../src/docs/sm-video'
import { changedProps, type PropValues } from '../src/docs/values'
import { formatHtml } from '../src/workbench/format-html'
import { formatLabel } from '../src/workbench/resources'
import { decodeQuery, encodeQuery, validScenario } from '../src/workbench/url-state'

describe('état dans l\'adresse (PG11)', () => {
  it('relit ce qu\'il écrit, pour chaque exemple des fiches', () => {
    for (const doc of Object.values(DOCS)) {
      for (const example of doc.examples) {
        const props = changedProps(doc, { ...example.props })
        const scenario = validScenario(doc, example.scenario ?? null)
        const query = encodeQuery(doc, { mediaId: 'cmabc123', scenario, props })
        const state = decodeQuery(doc, query)
        // Une prop toujours donnée (`base`) n'est pas dans l'adresse : elle revient avec les props validées.
        expect({ ...state, props: changedProps(doc, state.props) }, `${doc.name} ${example.id}`).toEqual({ mediaId: 'cmabc123', scenario, props })
      }
    }
  })

  it('n\'écrit les filtres d\'une galerie que s\'ils ont changé', () => {
    const doc = DOCS['sm-gallery']!
    const query = (values: PropValues) => encodeQuery(doc, { mediaId: null, scenario: null, props: changedProps(doc, values) })
    expect(changedProps(doc, {})).toEqual({ query: { kind: 'image' } })
    expect(query({})).toEqual({})
    expect(query({ query: {} })).toEqual({ query: 'all' })
    expect(decodeQuery(doc, { query: 'all' }).props).toEqual({ query: {} })
    expect(decodeQuery(doc, { query: 'video' }).props).toEqual({ query: { kind: 'video' } })
    expect(decodeQuery(doc, { query: 'folder' }).props).toEqual({})
  })

  it('garde un scénario connu, sauf celui par défaut', () => {
    expect(encodeQuery(smVideo, { mediaId: null, scenario: 'processing', props: {} })).toEqual({ scenario: 'processing' })
    expect(decodeQuery(smVideo, { scenario: 'processing' }).scenario).toBe('processing')
    expect(decodeQuery(smVideo, { scenario: 'real' }).scenario).toBeNull()
    expect(decodeQuery(smVideo, { scenario: '<script>' }).scenario).toBeNull()
    expect(decodeQuery(smImage, { scenario: 'processing' }).scenario).toBeNull()
    // SmProcessingStatus montre un traitement en cours par défaut : « real » s'écrit, « processing » non.
    expect(encodeQuery(smProcessingStatus, { mediaId: null, scenario: 'processing', props: {} })).toEqual({})
    expect(encodeQuery(smProcessingStatus, { mediaId: null, scenario: 'real', props: {} })).toEqual({ scenario: 'real' })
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
    expect(state).toEqual({ mediaId: null, scenario: null, props: { sizes: '100vw', fetchpriority: 'high' } })
  })

  it('n\'écrit que le média et les props modifiées', () => {
    expect(encodeQuery(smImage, { mediaId: null, scenario: null, props: {} })).toEqual({})
    expect(encodeQuery(smPicture, { mediaId: 'cm1', scenario: null, props: { sources: [{ media: '(max-width: 640px)', aspect: '1' }] } }))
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
