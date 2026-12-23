---
title: Webhooks
description: "Être prévenu quand les médias d’un projet changent : messages signés au format Standard Webhooks, vérification en JavaScript, PHP et Python, nouveaux essais et recettes."
---

Plutôt que de relire l’API sans cesse, votre serveur peut être **prévenu** quand les médias d’un projet changent : un nouvel envoi, une modification, une vidéo prête à être lue, une suppression. SurgeMedia envoie une requête `POST` signée à l’adresse de votre choix, quelques instants après le changement. Disponible depuis SurgeMedia 0.3.0, dans toutes les éditions.

Les messages suivent [Standard Webhooks](https://www.standardwebhooks.com/), un format ouvert : les bibliothèques officielles du standard (plusieurs langages) savent les vérifier, tout comme `verifyWebhook()` du client JavaScript.

## Créer une destination

1. Dans l’administration, ouvrez le projet, puis l’onglet **Webhooks**. Les propriétaires et les développeurs du projet le voient.
2. Choisissez **Nouveau webhook**, saisissez l’URL de votre application (`https://…`), une description facultative, et choisissez **Tous les événements** ou seulement certains. Un projet peut avoir jusqu’à 20 destinations.
3. Copiez le **secret de signature** (`whsec_…`) affiché après l’enregistrement : il n’est montré qu’une fois. Rangez-le dans l’environnement de votre application, par exemple `SURGE_MEDIA_WEBHOOK_SECRET`. Votre mot de passe peut vous être redemandé, comme pour une clé secrète de l’API.
4. Choisissez **Envoyer un test** : la page affiche la réponse de votre application (code HTTP, durée, début du corps).

Les médias de la bibliothèque partagée (hors de tout projet) n’envoient aucun webhook.

## Événements

| Type | Envoyé quand | `data`, en plus de `projectId` et `actor` |
| --- | --- | --- |
| `media.created` | Un média arrive dans le projet : envoi (administration, API, import), copie d’un autre média, déplacement depuis un autre projet | `origin` (`upload`, `duplicate`, `move`), `media` |
| `media.updated` | Le fichier est remplacé ou réécrit par le traitement, ou l’affiche, le point d’intérêt, la visibilité, le dossier, les étiquettes, le titre, le texte alternatif ou les pistes de texte changent | `changes` (champs modifiés), `media` |
| `media.trashed` | Le média part à la corbeille : il n’est plus servi, mais peut être restauré | `media` |
| `media.restored` | Le média sort de la corbeille | `media` |
| `media.deleted` | Le média est supprimé définitivement, ou déplacé vers un autre projet (qui reçoit `media.created`) | `reason` (`purged`, `moved`), `media` (identifiant, genre, version, `sourceRef` et `deletedAt` seulement) |
| `media.processing.completed` | Le traitement d’une vidéo ou d’un son est terminé : rendus, affiche et, pour une vidéo, streaming adaptatif sont prêts | `media` |
| `media.processing.failed` | Le traitement d’une vidéo ou d’un son a échoué définitivement | `error` (`code`, `detail`), `media` |
| `webhook.test` | **Envoyer un test** dans l’administration, vers cette seule destination | `endpointId` |

Un son déjà lu partout, comme un MP3, n’est pas traité : il n’envoie que `media.created` et il est prêt aussitôt. Dans cet événement, `media.processing` vaut alors `null` ; sinon, attendez la fin du traitement.

`media` est le média tel que l’API le renvoie à une clé secrète, à une différence près : **un message ne contient jamais de lien signé**. Pour un média privé, `url`, `sources`, `streaming`, `previewUrl`, `urlTemplate`, `poster.url`, `textTracks[].url` et `urlExpiresAt` valent `null` : relisez le média par l’API pour obtenir des liens. Les schémas complets sont dans la section **Webhooks** de la documentation interactive de l’API et de `GET /api/v1/openapi.json`.

`actor` dit qui a fait le changement : `{ "type": "user", "id": … }` (une personne dans l’administration), `{ "type": "credential", "id": …, "subject": … }` (une clé d’API, un jeton personnel, ou un jeton délégué avec son `subject`) ou `{ "type": "system" }` (traitement d’une vidéo ou d’un son, ligne de commande). Votre application peut ignorer les changements qu’elle a faits elle-même, et éviter les boucles.

## Format des messages

```http
POST /webhooks/surge-media HTTP/1.1
Content-Type: application/json
User-Agent: SurgeMedia-Webhooks
webhook-id: evt_cmx8f2k3q0004p08q
webhook-timestamp: 1766318400
webhook-signature: v1,Kp0…f7c=

{"type":"media.processing.completed","timestamp":"2026-12-21T12:00:00.000Z","data":{"projectId":"cmx…","actor":{"type":"system"},"media":{"id":"cmx…","kind":"video","visibility":"public","url":"https://media.example.com/m/…","sources":[…],"processing":{"status":"ready",…},…}}}
```

| En-tête | Contenu |
| --- | --- |
| `webhook-id` | Identifiant du message, le même à chaque essai et pour chaque destination |
| `webhook-timestamp` | Heure de l’envoi, en secondes depuis 1970 (UTC) |
| `webhook-signature` | `v1,` suivi du HMAC-SHA256 en base64 de `<webhook-id>.<webhook-timestamp>.<corps brut>`, avec pour clé les octets du base64 qui suit `whsec_` dans le secret. Deux signatures séparées par une espace pendant les 24 heures qui suivent un changement de secret |

## Vérifier la signature

Vérifiez chaque message avant de l’utiliser, sur le **corps brut** tel qu’il a été reçu : un corps lu en JSON puis resérialisé n’a plus les mêmes octets, et sa signature échoue.

### JavaScript et TypeScript

`verifyWebhook()` de [`@surge-media/client/server`](../../reference/sdks/) contrôle les en-têtes, refuse un horodatage décalé de plus de 5 minutes (`tolerance`, en secondes), compare les signatures à temps constant et renvoie l’événement typé. Il n’utilise que WebCrypto : Node.js 18+, Bun, Deno, Vercel et Cloudflare Workers.

```ts
// app/api/webhooks/surge-media/route.ts (Next.js), ou tout gestionnaire qui reçoit une Request
import { verifyWebhook, WebhookVerificationError } from '@surge-media/client/server'

export async function POST(request: Request) {
  let event
  try {
    event = await verifyWebhook({
      body: await request.text(),
      headers: request.headers,
      secret: process.env.SURGE_MEDIA_WEBHOOK_SECRET!,
    })
  }
  catch (error) {
    if (error instanceof WebhookVerificationError) return new Response(error.code, { status: 400 })
    throw error
  }
  switch (event.type) {
    case 'media.processing.completed':
      await markVideoReady(event.data.media.id)
      break
    case 'media.deleted':
      await forgetMedia(event.data.media.id)
      break
  }
  return new Response(null, { status: 204 })
}
```

Avec Express, lisez le corps en octets sur cette seule route :

```js
import express from 'express'
import { verifyWebhook } from '@surge-media/client/server'

app.post('/webhooks/surge-media', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const event = await verifyWebhook({ body: req.body, headers: req.headers, secret: process.env.SURGE_MEDIA_WEBHOOK_SECRET })
    await queue.add(event) // travail long ensuite
    res.sendStatus(204)
  }
  catch {
    res.sendStatus(400)
  }
})
```

Les codes d’erreur sont `missing-headers`, `timestamp`, `signature` et `payload` ; un secret absent ou mal formé lève une `TypeError`. Une destination abonnée à **Tous les événements** reçoit aussi les types ajoutés par les versions suivantes : ignorez un `type` inconnu et répondez quand même `2xx`.

### PHP

```php
<?php
$secret = base64_decode(substr(getenv('SURGE_MEDIA_WEBHOOK_SECRET'), strlen('whsec_')));
$body = file_get_contents('php://input'); // corps brut
$id = $_SERVER['HTTP_WEBHOOK_ID'] ?? '';
$timestamp = $_SERVER['HTTP_WEBHOOK_TIMESTAMP'] ?? '';
$signatures = explode(' ', $_SERVER['HTTP_WEBHOOK_SIGNATURE'] ?? '');

$expected = 'v1,' . base64_encode(hash_hmac('sha256', "$id.$timestamp.$body", $secret, true));
$fresh = ctype_digit($timestamp) && abs(time() - (int) $timestamp) <= 300;
$signed = count(array_filter($signatures, fn ($signature) => hash_equals($expected, $signature))) > 0;
if ($id === '' || !$fresh || !$signed) {
    http_response_code(400);
    exit;
}

$event = json_decode($body, true);
// $event['type'], $event['data']['media']…
http_response_code(204);
```

### Python

```python
import base64, hashlib, hmac, os, time
from flask import Flask, abort, request

app = Flask(__name__)
SECRET = base64.b64decode(os.environ["SURGE_MEDIA_WEBHOOK_SECRET"].removeprefix("whsec_"))

@app.post("/webhooks/surge-media")
def surge_media_webhook():
    body = request.get_data()  # corps brut, en octets
    message_id = request.headers.get("webhook-id", "")
    timestamp = request.headers.get("webhook-timestamp", "")
    signatures = request.headers.get("webhook-signature", "").split(" ")
    if not message_id or not timestamp.isdigit() or abs(time.time() - int(timestamp)) > 300:
        abort(400)
    digest = hmac.new(SECRET, f"{message_id}.{timestamp}.".encode() + body, hashlib.sha256).digest()
    expected = "v1," + base64.b64encode(digest).decode()
    if not any(hmac.compare_digest(expected.encode(), signature.encode()) for signature in signatures):
        abort(400)
    event = request.get_json()
    # event["type"], event["data"]["media"]…
    return "", 204
```

## Réponses, nouveaux essais et désactivation

- **Répondez `2xx` en moins de 15 secondes**, puis faites le travail long (file d’attente, tâche de fond). Le corps de votre réponse est ignoré ; son début apparaît dans l’historique des livraisons.
- Toute autre réponse, une redirection (jamais suivie), ou l’absence de réponse en 15 secondes compte comme un échec. SurgeMedia réessaie **10 fois sur environ 3 jours** (après 5 s, 5 min, 30 min, 2 h, 5 h, 10 h, 14 h, 20 h et 24 h, avec un peu de hasard). Un en-tête `Retry-After` est respecté jusqu’à une heure.
- Une destination est **désactivée automatiquement** quand elle répond `410 Gone`, après 3 jours sans succès (et 10 échecs d’affilée), ou quand plus de 50 000 livraisons l’attendent. Les propriétaires du projet et son créateur reçoivent un e-mail, et le tableau de bord le signale. Une fois votre application corrigée, choisissez **Réactiver**, puis **Renvoyer les échecs des 7 derniers jours**.
- **Mettez en pause** une destination pendant une maintenance : rien n’est envoyé, et les changements faits entre-temps ne sont pas gardés pour elle.
- La page de chaque destination liste ses livraisons pendant 30 jours : état, essais, code HTTP, durée, début de la réponse et corps envoyé. Une livraison en échec peut être renvoyée depuis sa page.

## Doublons et ordre

- Les messages arrivent **au moins une fois** : après un délai dépassé, votre application peut recevoir un message déjà traité. Gardez les `webhook-id` des derniers jours et ignorez un identifiant connu.
- Les messages arrivent **sans ordre garanti** : un nouvel essai peut doubler un message plus récent. Quand l’ordre compte, comparez `media.updatedAt` ou `media.version`, ou relisez le média par l’API.
- Un changement donne un message : la modification de plusieurs champs envoie un seul `media.updated`, avec tous les champs dans `changes`.

## Sécurité

- Les destinations sont **en HTTPS seulement**. Les adresses internes (boucle locale, réseaux privés, métadonnées du cloud) sont refusées, sauf si l’exploitant de l’installation ouvre certains réseaux à ses applications internes (`NUXT_WEBHOOKS_ALLOWED_NETWORKS`, qui permet aussi `http://` vers eux). Chaque adresse résolue est contrôlée de nouveau à la connexion, et les redirections ne sont jamais suivies.
- **Changez le secret** avec **Changer le secret** sur la page de la destination : pendant 24 heures, chaque message porte les deux signatures, nouveau secret d’abord. Déployez le nouveau secret dans votre application pendant ce délai.
- Contrôlez toujours l’**horodatage** en plus de la signature : un message intercepté ne peut pas être rejoué plus tard.
- Les secrets sont chiffrés en base. La création d’une destination, le changement de son secret et sa suppression sont inscrits au journal d’audit.
- Les webhooks sont coupés sur la démo publique : essayez-les sur votre propre installation.

## Recettes

### Attendre qu’une vidéo soit prête

Gardez l’identifiant du média renvoyé par l’envoi, affichez un état « en traitement », puis mettez-le à jour à la réception de `media.processing.completed` (lisez `media.sources` et `media.streaming`) ou de `media.processing.failed` (affichez `error.code`). Inutile de relire l’API : un message par vidéo.

### Purger un CDN ou un cache

Un CDN garde longtemps les médias publics. Quand un média devient privé, part à la corbeille, quitte le projet, ou que son fichier est remplacé et que l’ancien doit disparaître, le CDN peut encore en servir des copies. À la réception de `media.updated` (avec `visibility` ou `file` dans `changes`), de `media.trashed` et de `media.deleted`, purgez les URL du média en cache : elles commencent toutes par `/m/<identifiant du média>/` sur votre domaine des médias, si bien qu’une purge par préfixe couvre l’original, les dérivés, les rendus et le streaming. Les mêmes messages indiquent à vos propres caches (pages, réponses d’API) de laisser tomber le média.

### Tenir à jour un index de recherche ou un catalogue

Ajoutez ou mettez à jour à la réception de `media.created`, `media.updated` et `media.restored` ; retirez à la réception de `media.trashed` et `media.deleted`. Utilisez `media.sourceRef` pour retrouver les médias importés d’un autre système. Ignorez les messages dont `actor` est la clé de la synchronisation elle-même.
