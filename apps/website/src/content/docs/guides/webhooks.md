---
title: Webhooks
description: "Get notified when the media of a project change: signed messages in the Standard Webhooks format, verification in JavaScript, PHP and Python, retries, and recipes."
---

Instead of reading the API again and again, your server can be **notified** when the media of a project change: a new upload, an edit, a video ready to play, a deletion. SurgeMedia sends a signed `POST` request to the URL you choose, a few moments after the change. Available since SurgeMedia 0.3.0, in every edition.

Messages follow [Standard Webhooks](https://www.standardwebhooks.com/), an open format: the official libraries of the standard (several languages) can verify them, as well as `verifyWebhook()` of the JavaScript client.

## Create an endpoint

1. In the administration, open the project, then the **Webhooks** tab. Project owners and developers see it.
2. Select **New webhook**, enter the URL of your application (`https://…`), an optional description, and choose **All events** or only some of them. A project can have up to 20 endpoints.
3. Copy the **signing secret** (`whsec_…`) shown after saving: it is shown only once. Store it in the environment of your application, for example `SURGE_MEDIA_WEBHOOK_SECRET`. Your password may be asked again, as for a secret API key.
4. Select **Send a test**: the page shows the answer of your application (HTTP code, duration, start of the body).

Media of the shared library (outside any project) send no webhook.

## Events

| Type | Sent when | `data`, besides `projectId` and `actor` |
| --- | --- | --- |
| `media.created` | A media item arrives in the project: upload (administration, API, import), copy of another media item, move from another project | `origin` (`upload`, `duplicate`, `move`), `media` |
| `media.updated` | The file is replaced or rewritten by processing, or the poster, focal point, visibility, folder, tags, title, alternative text or text tracks change | `changes` (list of changed fields), `media` |
| `media.trashed` | The media item goes to the trash: no longer served, but restorable | `media` |
| `media.restored` | The media item leaves the trash | `media` |
| `media.deleted` | The media item is deleted for good, or moved to another project (which receives `media.created`) | `reason` (`purged`, `moved`), `media` (id, kind, version, `sourceRef`, `deletedAt` only) |
| `media.processing.completed` | Processing of a video or an audio file is finished: renditions, poster and, for a video, adaptive streaming are ready | `media` |
| `media.processing.failed` | Processing of a video or an audio file failed for good | `error` (`code`, `detail`), `media` |
| `webhook.test` | **Send a test** in the administration, to this endpoint only | `endpointId` |

An audio file that already plays everywhere, such as an MP3, is not processed: it sends `media.created` alone, and is ready at once. In that event, `media.processing` is `null`; when it is not, wait for the end of processing.

`media` is the media item as the API returns it to a secret key, with one difference: **a message never contains a signed link**. For a private media item, `url`, `sources`, `streaming`, `previewUrl`, `urlTemplate`, `poster.url`, `textTracks[].url` and `urlExpiresAt` are `null`: read the media item through the API to get links. The complete schemas are in the **Webhooks** section of the interactive API documentation and of `GET /api/v1/openapi.json`.

`actor` tells who made the change: `{ "type": "user", "id": … }` (a person in the administration), `{ "type": "credential", "id": …, "subject": … }` (an API key, a personal token, or a delegated token with its `subject`) or `{ "type": "system" }` (video or audio processing, command line). Your application can ignore the changes it made itself, and avoid loops.

## Message format

```http
POST /webhooks/surge-media HTTP/1.1
Content-Type: application/json
User-Agent: SurgeMedia-Webhooks
webhook-id: evt_cmx8f2k3q0004p08q
webhook-timestamp: 1766318400
webhook-signature: v1,Kp0…f7c=

{"type":"media.processing.completed","timestamp":"2026-12-21T12:00:00.000Z","data":{"projectId":"cmx…","actor":{"type":"system"},"media":{"id":"cmx…","kind":"video","visibility":"public","url":"https://media.example.com/m/…","sources":[…],"processing":{"status":"ready",…},…}}}
```

| Header | Content |
| --- | --- |
| `webhook-id` | Message id, the same on every attempt and for every endpoint |
| `webhook-timestamp` | Time of sending, in seconds since 1970 (UTC) |
| `webhook-signature` | `v1,` followed by the base64 HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the bytes of the base64 that follows `whsec_` in the secret. Two signatures separated by a space for 24 hours after a secret change |

## Verify the signature

Check every message before using it, on the **raw body** as received: a body parsed as JSON then serialized again no longer has the same bytes, and its signature fails.

### JavaScript and TypeScript

`verifyWebhook()` of [`@surge-media/client/server`](../../reference/sdks/) checks the headers, rejects a timestamp more than 5 minutes off (`tolerance`, in seconds), compares the signatures in constant time and returns the typed event. It uses WebCrypto only: Node.js 18+, Bun, Deno, Vercel and Cloudflare Workers.

```ts
// app/api/webhooks/surge-media/route.ts (Next.js), or any handler that receives a Request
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

With Express, read the body as bytes on this route only:

```js
import express from 'express'
import { verifyWebhook } from '@surge-media/client/server'

app.post('/webhooks/surge-media', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const event = await verifyWebhook({ body: req.body, headers: req.headers, secret: process.env.SURGE_MEDIA_WEBHOOK_SECRET })
    await queue.add(event) // long work later
    res.sendStatus(204)
  }
  catch {
    res.sendStatus(400)
  }
})
```

The error codes are `missing-headers`, `timestamp`, `signature` and `payload`; a missing or malformed secret throws a `TypeError`. An endpoint subscribed to **All events** also receives the types added by later versions: ignore an unknown `type` and answer `2xx` anyway.

### PHP

```php
<?php
$secret = base64_decode(substr(getenv('SURGE_MEDIA_WEBHOOK_SECRET'), strlen('whsec_')));
$body = file_get_contents('php://input'); // raw body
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
    body = request.get_data()  # raw body, as bytes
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

## Answers, retries and disabling

- **Answer `2xx` within 15 seconds**, then do the long work (queue, background task). The body of your answer is ignored; its start appears in the delivery history.
- Any other answer, a redirect (never followed), or no answer within 15 seconds counts as a failure. SurgeMedia tries again **10 times over about 3 days** (after 5 s, 5 min, 30 min, 2 h, 5 h, 10 h, 14 h, 20 h and 24 h, with a little randomness). A `Retry-After` header is honoured up to one hour.
- An endpoint is **disabled automatically** when it answers `410 Gone`, after 3 days without success (and 10 failures in a row), or when more than 50,000 deliveries wait for it. The project owners and its creator receive an e-mail, and the dashboard shows it. Once your application is fixed, select **Turn back on**, then **Resend the failures of the last 7 days**.
- **Pause** an endpoint during maintenance: nothing is sent, and the changes made meanwhile are not kept for it.
- The page of each endpoint lists its deliveries for 30 days: status, attempts, HTTP code, duration, start of the answer and body sent. A delivery in failure can be sent again from its page.

## Duplicates and order

- Messages arrive **at least once**: after a timeout, your application may receive a message it already handled. Keep the `webhook-id` values of the last days and ignore a known one.
- Messages arrive **in no guaranteed order**: a retry can overtake a newer message. When order matters, compare `media.updatedAt` or `media.version`, or read the media item again through the API.
- One change gives one message: an edit of several fields sends a single `media.updated` with every field in `changes`.

## Security

- Destinations are **HTTPS only**. Internal addresses (loopback, private networks, cloud metadata) are refused, unless the operator of the installation opens some networks for internal applications (`NUXT_WEBHOOKS_ALLOWED_NETWORKS`, which also allows `http://` towards them). Each resolved address is checked again at connection time, and redirects are never followed.
- **Rotate the secret** with **Change the secret** on the endpoint page: for 24 hours, every message carries both signatures, new secret first. Deploy the new secret to your application during that time.
- Always check the **timestamp** as well as the signature: it prevents an intercepted message from being replayed later.
- Secrets are encrypted in the database. Creating an endpoint, changing its secret and deleting it are recorded in the audit log.
- Webhooks are off on the public demo: try them on your own installation.

## Recipes

### Wait for a video to be ready

Store the media id returned by the upload, show a "processing" state, then update it on `media.processing.completed` (play `media.sources` and `media.streaming`) or `media.processing.failed` (show `error.code`). No polling needed: one message per video.

### Purge a CDN or a cache

A CDN keeps public media for a long time. When a media item becomes private, goes to the trash, leaves the project, or has its file replaced and the old one must disappear, the CDN can still serve copies. On `media.updated` (with `visibility` or `file` in `changes`), `media.trashed` and `media.deleted`, purge the cached URLs of the media item: they all start with `/m/<media id>/` on your media domain, so a purge by prefix covers the original, derivatives, renditions and streaming. The same messages tell your own caches (pages, API responses) to drop the media item.

### Keep a search index or a catalog in sync

Insert or update on `media.created`, `media.updated` and `media.restored`; remove on `media.trashed` and `media.deleted`. Use `media.sourceRef` to match media imported from another system. Ignore the messages whose `actor` is the key of the synchronization itself.
