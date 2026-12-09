import { knownPresets, type Preset } from '@surge-media/client'
import { computed, shallowRef } from 'vue'
import { clientFor, type CredentialChoice } from './clients'

const cache = new Map<CredentialChoice, Promise<Preset[] | null>>()

/** Noms des préréglages connus (intégrés, puis ceux du projet une fois lus), pour les contrôles `preset(s)`. */
export function usePresetNames(credential: CredentialChoice = 'auto') {
  const projectPresets = shallowRef<Preset[] | null>(null)
  let request = cache.get(credential)
  if (!request) {
    const client = clientFor(credential)
    request = client ? client.presets().catch(() => null) : Promise.resolve(null)
    cache.set(credential, request)
  }
  void request.then(value => (projectPresets.value = value))
  return computed(() => knownPresets(projectPresets.value).map(preset => preset.name))
}
