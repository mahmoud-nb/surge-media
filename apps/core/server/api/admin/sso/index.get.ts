/**
 * GET /api/admin/sso — réglages de la connexion par le fournisseur d'identité (`settings:manage`) : état et raison d'un
 * empêchement, adresse de retour à déclarer, réglages, provenance du secret client (jamais sa valeur), résultat de mon
 * dernier essai, comptes reliés, administrateurs non reliés, comptes de secours utilisables.
 */
export default defineEventHandler(async event => ssoAdminView(event, await requireAuth(event, 'settings:manage')))
