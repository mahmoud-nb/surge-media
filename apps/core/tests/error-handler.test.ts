import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import deliveryErrorHandler, { wantsShortError } from '../server/lib/http/error-handler'

describe('erreurs de /m/', () => {
  let server: Server
  let base: string
  const next = vi.fn()

  beforeAll(async () => {
    // h3 : celui de Nuxt (pas une dépendance directe du core) ; ses fonctions sont des imports automatiques de Nitro.
    const h3 = createRequire(createRequire(import.meta.url).resolve('nuxt/package.json'))('h3') as typeof import('h3')
    for (const [name, value] of Object.entries(h3)) if (typeof value === 'function') vi.stubGlobal(name, value)
    const app = h3.createApp({
      onError: async (error, event) => {
        await deliveryErrorHandler(error, event, {
          defaultHandler: ({ statusCode, statusMessage, data }) => ({ status: statusCode, statusText: statusMessage ?? '', headers: { 'content-type': 'application/json' }, body: { statusCode, statusMessage, data } }),
        })
        if (event.handled) return
        next()
        await h3.send(event, '<html>', 'text/html')
      },
    })
    app.use(h3.defineEventHandler(() => {
      throw h3.createError({ statusCode: 400, statusMessage: 'INVALID_TRANSFORM', data: { code: 'INVALID_TRANSFORM' } })
    }))
    server = createServer(h3.toNodeListener(app))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    await new Promise(resolve => server.close(resolve))
    vi.unstubAllGlobals()
  })

  it('image, vidéo, script : JSON court ; navigation et autres adresses : page d\'erreur', () => {
    expect(wantsShortError('/m/abc/v1/x.png', 'image/avif,image/webp,*/*;q=0.8')).toBe(true)
    expect(wantsShortError('/m/abc/v1/x.png', undefined)).toBe(true)
    expect(wantsShortError('/m/abc/v1/x.png', 'text/html,application/xhtml+xml,*/*;q=0.8')).toBe(false)
    expect(wantsShortError('/inconnu', '*/*')).toBe(false)
    expect(wantsShortError('/media', '*/*')).toBe(false)
  })

  it('statut, code et Vary gardés, sans passer par le gestionnaire suivant', async () => {
    const response = await fetch(`${base}/m/abc/v1/w_0/x.webp`, { headers: { accept: 'image/webp,*/*' } })
    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('vary')).toBe('Accept')
    expect(await response.json()).toMatchObject({ statusCode: 400, data: { code: 'INVALID_TRANSFORM' } })
    expect(next).not.toHaveBeenCalled()
  })

  it('visiteur qui ouvre l\'adresse : le gestionnaire suivant répond', async () => {
    const response = await fetch(`${base}/m/abc/v1/w_0/x.webp`, { headers: { accept: 'text/html' } })
    expect(await response.text()).toBe('<html>')
    expect(next).toHaveBeenCalledOnce()
  })
})
