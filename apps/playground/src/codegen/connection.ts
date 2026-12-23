import type { DocCredential } from '../docs/schema'
import { jsString } from './format'
import { type CodeBlock, type CodeContext, PUBLISHABLE_PLACEHOLDER, TOKEN_ROUTE, UPLOAD_TOKEN_ROUTE } from './types'

function tokenRoute(credential: DocCredential): string {
  return credential === 'upload' ? UPLOAD_TOKEN_ROUTE : TOKEN_ROUTE
}

/**
 * Identifiant du code généré (PG3) : la clé publique pour l'affichage des médias publics, des jetons délégués émis
 * par le back-end sinon. Valeurs réelles de l'aperçu (adresse, projet, clé publique), jamais de clé secrète (PG10).
 */
export function connectionLines(context: Pick<CodeContext, 'connection'> & { doc: { credential: DocCredential } }, indent = '  '): string[] {
  const { baseUrl, projectId, publishableKey } = context.connection
  const lines = [`${indent}baseUrl: ${jsString(baseUrl)},`, `${indent}projectId: ${jsString(projectId)},`]
  if (context.doc.credential === 'publishable') {
    lines.push(`${indent}publishableKey: ${jsString(publishableKey || PUBLISHABLE_PLACEHOLDER)},`)
  }
  else {
    lines.push(
      `${indent}getToken: () =>`,
      `${indent}  fetch(${jsString(tokenRoute(context.doc.credential))}, { method: 'POST' }).then(response => response.json()),`,
    )
  }
  return lines
}

/** Option `analytics` (statistiques allumées dans l'aperçu) : vues et lectures mesurées par les composants. */
export function analyticsLines(context: Pick<CodeContext, 'analytics' | 't'>, indent = '  '): string[] {
  return context.analytics ? [`${indent}analytics: true, // ${context.t('code.comments.analytics')}`] : []
}

/** Route du back-end qui émet les jetons délégués (comme la documentation des SDK, avec Express). */
export function tokenServerBlock(context: Pick<CodeContext, 't'> & { props?: CodeContext['props'], doc: { credential: DocCredential } }): CodeBlock {
  const { credential } = context.doc
  const uploads = credential === 'upload' || (credential === 'pick' && context.props?.upload !== false)
  const scopes = uploads ? 'UPLOAD_SCOPES' : 'DISPLAY_SCOPES'
  const granted = context.props?.folderActions === true ? `[...${scopes}, 'media:write']` : scopes
  // Parcourir tout un projet n'est presque jamais voulu : la limite par dossier est montrée là où elle compte.
  const folder = credential === 'manage' || credential === 'pick' ? `\n    // folderId: user.folderId, // ${context.t('code.comments.tokenFolder')}` : ''
  return {
    language: 'ts',
    file: 'server.ts',
    code: `import express from 'express'
import { createDelegatedToken, ${scopes} } from '@surge-media/client/server'

const app = express()

app.post(${jsString(tokenRoute(credential))}, async (req, res) => {
  const user = req.user // ${context.t('code.comments.auth')}
  if (!user) return res.sendStatus(401)
  res.json(await createDelegatedToken({
    baseUrl: process.env.SURGE_MEDIA_URL!,
    projectId: process.env.SURGE_MEDIA_PROJECT!,
    secretKey: process.env.SURGE_MEDIA_SECRET_KEY!, // ${context.t('code.comments.secret')}
    scopes: ${granted},${folder}
    subject: String(user.id),
    origin: req.get('origin'),
  }))
})`,
  }
}
