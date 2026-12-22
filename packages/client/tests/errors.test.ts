import { describe, expect, it } from 'vitest'
import { errorFromBody, SurgeApiError } from '../src/errors'

const noHeader = () => null

describe('SurgeApiError.errors', () => {
  it('est absent sans champ invalide (Astro lirait une liste vide comme une erreur groupée)', () => {
    expect(new SurgeApiError({ status: 0, code: 'NETWORK_ERROR' }).errors).toBeUndefined()
    expect(errorFromBody(401, { code: 'TOKEN_INVALID' }, noHeader).errors).toBeUndefined()
    expect(errorFromBody(400, { code: 'INVALID_REQUEST', errors: [] }, noHeader).errors).toBeUndefined()
  })

  it('donne les champs invalides signalés par l\'API', () => {
    const errors = [{ path: 'limit', message: 'Too big' }]
    expect(errorFromBody(400, { code: 'INVALID_REQUEST', errors }, noHeader).errors).toEqual(errors)
  })
})
