import type { H3Event } from 'h3'
import { deriveSecret } from 'nuxt/server'

/**
 * Cookies scellés à durée courte : état d'une connexion en plusieurs étapes (défi et configuration de la double
 * authentification, parcours chez le fournisseur d'identité), sans rien garder en base. Contenu chiffré et signé avec
 * une clé dérivée de NUXT_APP_SECRET, propre à chaque usage ; HTTP-only ; même exigence HTTPS que la session.
 */
export interface SealedCookie {
  name: string
  /** Contexte de la clé (`surge-media:…`) : un cookie d'un usage ne se lit pas dans un autre. */
  purpose: string
  maxAge: number
  path: string
  /** `strict`, sauf pour un cookie attendu au retour d'un autre site (`lax`). */
  sameSite: 'strict' | 'lax'
}

async function sealedOptions(event: H3Event, cookie: SealedCookie) {
  const config = useRuntimeConfig(event).session
  return {
    name: cookie.name,
    password: await deriveSecret(cookie.purpose),
    maxAge: cookie.maxAge,
    cookie: { httpOnly: true, secure: !config.cookie || config.cookie.secure !== false, sameSite: cookie.sameSite, path: cookie.path },
  }
}

/** Contenu du cookie s'il est présent, intact et pas encore échu (`expiresAt`, ms) ; null sinon. */
export async function readSealedCookie<T extends { expiresAt: number }>(event: H3Event, cookie: SealedCookie): Promise<T | null> {
  // Pas de cookie : ne pas appeler useSession, qui en poserait un vide.
  if (!getCookie(event, cookie.name)) return null
  const session = await useSession<Partial<T>>(event, await sealedOptions(event, cookie))
  const data = session.data as Partial<T>
  return data.expiresAt && data.expiresAt > Date.now() ? data as T : null
}

export async function writeSealedCookie<T extends object>(event: H3Event, cookie: SealedCookie, data: T): Promise<void> {
  const session = await useSession<T>(event, await sealedOptions(event, cookie))
  await session.clear()
  await session.update(data)
}

export async function clearSealedCookie(event: H3Event, cookie: SealedCookie): Promise<void> {
  if (!getCookie(event, cookie.name)) return
  const session = await useSession(event, await sealedOptions(event, cookie))
  await session.clear()
}
