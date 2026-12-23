import { apiMediaListQuerySchema } from '#shared/schemas/api'
import { API_TAG_VIEWER } from '#shared/utils/tags'
import { getGlobalTagsRevision, getRevision } from '../../../../../lib/cache/revisions'
import { defineApiHandler, parseApiQuery, requireApiProject } from '../../../../../lib/api/context'
import { apiProblem } from '../../../../../lib/api/problem'
import { listApiMedia } from '../../../../../lib/api/queries'
import { activeProcessingParts, apiLinkExpiry, etagMatches, seesSourceRef, toApiMedia, weakEtag } from '../../../../../lib/api/serializers'
import { mediaBaseUrl } from '../../../../../lib/media/urls'
import { resolveTagSlugs, tagFilterWhere } from '../../../../../lib/tags/service'

defineRouteMeta({
  openAPI: {
    'operationId': 'listMedia',
    'tags': ['media'],
    'summary': 'Liste et recherche des médias',
    'description': 'Médias actifs du projet (hors corbeille), triés et paginés par curseur ; filtres combinables (étiquettes : `tags`, au moins une par défaut, toutes avec `tagMatch=all`). `sourceRef` et `checksum` (clé secrète ou jeton personnel) retrouvent un média importé par sa référence d\'origine ou par l\'empreinte de son fichier. Clé publique : médias publics seulement, et liste ou recherche seulement si le projet l\'autorise (sinon `ids` uniquement). URL des médias privés signées pour environ une heure. Démo publique : seuls les médias de l\'exemple sont listés, pas ceux que des visiteurs ont ajoutés (ils ne sont servis qu\'à une session de la démo). `ETag` → 304 sans exécuter la requête ; une page qui contient une vidéo en attente ou en cours de traitement est relue à chaque revalidation (son `ETag` suit l\'avancement de `processing`).',
    'x-scopes': ['media:read'],
    'x-credentials': ['publishable', 'secret', 'personal', 'delegated'],
    'x-query': 'MediaListQuery',
    'x-errors': [
      'INVALID_REQUEST',
      'INVALID_CURSOR',
      'LISTING_DISABLED',
      'CREDENTIAL_NOT_ALLOWED',
      'FOLDER_NOT_FOUND',
      'TAG_NOT_FOUND',
      'PROJECT_NOT_FOUND',
      'PROJECT_ARCHIVED',
      'INSUFFICIENT_SCOPE',
    ],
    'responses': {
      200: { $ref: '#/components/responses/MediaList' },
      304: { $ref: '#/components/responses/NotModified' },
    },
    'x-i18n': {
      en: {
        summary: 'List and search media',
        description: 'Active media of the project (outside the trash), sorted and paginated with a cursor; filters can be combined (tags: `tags`, at least one by default, all of them with `tagMatch=all`). `sourceRef` and `checksum` (secret key or personal token) find an imported media item by its source reference or by the checksum of its file. Publishable key: public media only, and listing or search only when the project allows it (otherwise `ids` only). URLs of private media are signed for about an hour. Public demo: only the sample media are listed, not those added by visitors (they are only served to a signed-in demo session). `ETag` → 304 without running the query; a page that contains a video waiting for or undergoing processing is read again on each revalidation (its `ETag` follows the progress of `processing`).',
      },
    },
  },
})

/**
 * GET /api/v1/projects/:projectId/media — ?q&kind&visibility&folder&recursive&tags&tagMatch&untagged&ids&sourceRef&checksum&sort&limit&cursor&withTotal
 * (portée media:read) → { items: Media[], nextCursor, total? }.
 * `sourceRef`, `checksum` (import d'un stock existant, .claude/architecture-import.md) : clé secrète ou jeton
 * personnel seulement (403 CREDENTIAL_NOT_ALLOWED), comme la lecture du champ `sourceRef`.
 * Clé publique : médias publics seulement, et liste/recherche seulement si le projet a activé la
 * « liste publique » (sinon `ids` uniquement : 403 LISTING_DISABLED).
 * Mode démo, sans session : médias de référence seulement (DM8, même règle que la diffusion /m/).
 * `folder` : identifiant ou `root` (+ `recursive` : sous-dossiers compris) ; 404 FOLDER_NOT_FOUND.
 * ETag = révision de l'espace (médias et dossiers) + requête + audience + tranche des URL signées : un If-None-Match
 * identique répond 304 sans exécuter la requête. La révision suit les changements d'état du traitement des
 * vidéos, pas son avancement (écrit sur la tâche seule) : une page qui contient un traitement en attente ou en
 * cours reçoit un ETag qui inclut aussi ses tâches (`activeProcessingParts`), jamais égal à celui de la
 * révision seule — sa revalidation relit la page, puis répond 304 si rien n'a bougé. Ces pages sont rares
 * et passagères : les autres gardent le 304 sans requête.
 */
export default defineApiHandler(async (event, principal) => {
  const access = await requireApiProject(event, principal, 'media:read')
  const { project, publicOnly, reach } = access
  const query = parseApiQuery(event, apiMediaListQuerySchema)
  if (publicOnly && !project.publicListing && !query.ids) {
    throw apiProblem('LISTING_DISABLED', 'This project does not allow listing with a publishable key: request media by ids, or enable public listing.')
  }

  const server = seesSourceRef(principal)
  if ((query.sourceRef || query.checksum) && !server) {
    throw apiProblem('CREDENTIAL_NOT_ALLOWED', 'The sourceRef and checksum filters require a secret key or a personal token.')
  }

  // Démo sans session : médias de référence seulement (DM8), comme la diffusion ; jamais hors démo.
  const demoWhere = await demoVisibleMediaWhere(event)
  const expires = apiLinkExpiry()
  const revision = await getRevision({ type: 'project', id: project.id })
  // Révision des étiquettes globales : renommer une globale change `tags` des médias sans toucher l'espace.
  const parts = ['media-list', project.id, revision, await getGlobalTagsRevision(), query, publicOnly ? 'public' : server ? 'server' : 'full', expires, ...(demoWhere ? ['demo-reference'] : []), ...(reach ? ['folder', reach.rootId] : [])]
  const etag = weakEtag(parts)
  const ifNoneMatch = getRequestHeader(event, 'if-none-match')
  if (etagMatches(ifNoneMatch, etag)) {
    setResponseHeader(event, 'ETag', etag)
    setResponseStatus(event, 304)
    return null
  }

  const tagIds = query.tags ? await resolveTagSlugs(project.id, query.tags, API_TAG_VIEWER, true) : []
  const tagWhere = await tagFilterWhere(tagIds, { slugs: query.tags, match: query.tagMatch, untagged: query.untagged }, API_TAG_VIEWER)
  const page = await listApiMedia(access, query, tagWhere, demoWhere)
  // Traitement en attente ou en cours dans la page : son avancement entre dans l'ETag (voir l'en-tête).
  const active = activeProcessingParts(page.items)
  const pageEtag = active ? weakEtag([...parts, active]) : etag
  setResponseHeader(event, 'ETag', pageEtag)
  if (active && etagMatches(ifNoneMatch, pageEtag)) {
    setResponseStatus(event, 304)
    return null
  }
  const base = mediaBaseUrl(event)
  return {
    items: page.items.map(media => toApiMedia(media, base, expires, principal)),
    nextCursor: page.nextCursor,
    ...(page.total === undefined ? {} : { total: page.total }),
  }
})
