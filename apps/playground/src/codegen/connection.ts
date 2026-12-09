import { jsString } from './format'
import { type CodeBlock, type CodeContext, PUBLISHABLE_PLACEHOLDER, TOKEN_ROUTE } from './types'

/**
 * Identifiant du code généré (PG3) : la clé publique pour l'affichage des médias publics, des jetons délégués émis
 * par le back-end sinon. Valeurs réelles de l'aperçu (adresse, projet, clé publique), jamais de clé secrète (PG10).
 */
export function connectionLines(context: CodeContext, indent = '  '): string[] {
  const { baseUrl, projectId, publishableKey } = context.connection
  const lines = [`${indent}baseUrl: ${jsString(baseUrl)},`, `${indent}projectId: ${jsString(projectId)},`]
  if (context.doc.credential === 'publishable') {
    lines.push(`${indent}publishableKey: ${jsString(publishableKey || PUBLISHABLE_PLACEHOLDER)},`)
  }
  else {
    lines.push(
      `${indent}getToken: () =>`,
      `${indent}  fetch(${jsString(TOKEN_ROUTE)}, { method: 'POST' }).then(response => response.json()),`,
    )
  }
  return lines
}

/** Route du back-end qui émet les jetons délégués (comme la documentation des SDK, avec Express). */
export function tokenServerBlock(context: CodeContext): CodeBlock {
  return {
    language: 'ts',
    file: 'server.ts',
    code: `import express from 'express'
import { createDelegatedToken, DISPLAY_SCOPES } from '@surge-media/client/server'

const app = express()

app.post(${jsString(TOKEN_ROUTE)}, async (req, res) => {
  const user = req.user // ${context.t('code.comments.auth')}
  if (!user) return res.sendStatus(401)
  res.json(await createDelegatedToken({
    baseUrl: process.env.SURGE_MEDIA_URL!,
    projectId: process.env.SURGE_MEDIA_PROJECT!,
    secretKey: process.env.SURGE_MEDIA_SECRET_KEY!, // ${context.t('code.comments.secret')}
    scopes: DISPLAY_SCOPES,
    subject: String(user.id),
    origin: req.get('origin'),
  }))
})`,
  }
}
