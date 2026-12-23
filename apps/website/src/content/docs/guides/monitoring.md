---
title: Monitoring
description: "Know that your installation is healthy: health probe, alerts by email or webhook, Prometheus metrics, JSON logs and OpenTelemetry traces."
---

SurgeMedia watches itself and warns you when something goes wrong. It also feeds your own tools: a probe, metrics, logs and traces. Nothing goes through a service of the publisher. Alerts, JSON logs and traces: from SurgeMedia 0.5.0, in every edition.

## Where to start

| You want to | Set up |
| --- | --- |
| Know that the server is down | An **external** probe on `/api/health` |
| Hear about a full disk, unreachable storage or stuck videos | [Operations alerts](#operations-alerts), by email or webhook |
| Follow the load and choose your own thresholds | [Prometheus metrics](#prometheus-metrics) |
| Find the cause of an error | [JSON logs](#logs) |
| Understand why something is slow | [OpenTelemetry traces](#opentelemetry-traces) |

For a small installation, the first two rows are enough.

## Health probe

`GET /api/health` answers **200** when the database, the storage and image processing respond, **503** otherwise. It reveals neither the host name nor the version. The Docker image uses it as its `HEALTHCHECK`. The probe answers within 5 seconds, even when the database or the storage no longer does: set the timeout of your tool accordingly.

:::caution[A stopped server warns nobody]
Alerts leave from the server. If it is stopped, frozen or cut off from the network, no message goes out. Query `/api/health` from another machine, with Uptime Kuma or your hosting provider’s service, for example.
:::

## Operations alerts

Every minute, the server checks these conditions:

| Code | The alert opens when |
| --- | --- |
| `disk.low` | A volume the server writes to has less than 1 GB free, or less than 5% of its size (20 GB at most) |
| `storage.unreachable` | The media storage has not answered for 3 checks |
| `database.unreachable` | The database has not answered for 3 checks |
| `database.pressure` | The SQLite database is under pressure |
| `video.stuck` | Videos or audio files have been waiting for 30 minutes and none is being processed |
| `video.failures` | Processing failed for good for at least 5 videos or audio files within an hour |
| `webhooks.backlog` | More than 10,000 webhook deliveries are waiting |
| `http.errors` | At least 2% of the responses are 5xx errors over 10 minutes, and at least 20 of them |
| `license.expiring` | The commercial license expires within 30 days, or has expired |

You get a message when an alert opens, a reminder every day while the problem lasts (every week for the license), then a message when it is resolved. With several servers on the same database, only one sends each message.

### By email

In **My account › Operations alerts**, choose **Subscribe**. The section is for administrators only, and sending email (SMTP) must be configured. The dashboard reminds you as long as nobody is notified.

### By webhook

Set two variables, then restart the server:

```bash
NUXT_ALERTS_WEBHOOK_URL=https://n8n.example.com/webhook/surge-media
NUXT_ALERTS_WEBHOOK_SECRET=whsec_…
```

Generate the secret with:

```bash
node -e "console.log('whsec_' + require('node:crypto').randomBytes(32).toString('base64'))"
```

Messages are signed like [project webhooks](../webhooks/), in the [Standard Webhooks](https://www.standardwebhooks.com/) format: `ops.alert.opened` when an alert opens and at each reminder, `ops.alert.resolved` when it is over, `ops.alert.test` for a test. The address can belong to your internal network.

Slack, Discord and Teams expect their own format. A short relay is enough, since every message holds a sentence ready to pass on, in English and French:

```ts
import { verifyWebhook, type SurgeOpsEvent } from '@surge-media/client/server'

export async function POST(request: Request) {
  const event = await verifyWebhook<SurgeOpsEvent>({
    body: await request.text(),
    headers: request.headers,
    secret: process.env.SURGE_MEDIA_ALERTS_SECRET!,
  })
  await fetch(process.env.SLACK_WEBHOOK_URL!, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: event.data.message.en }),
  })
  return new Response(null, { status: 204 })
}
```

### Check that messages arrive

**Settings › Monitoring** shows open alerts, the last resolved ones and who is notified. **Send a test message** writes to your address and to the webhook, then gives the result of each.

### Keys and tokens about to expire

When a secret key or a personal token is about to expire, the owners of the project or the holder of the token get an email 7 days before, then the day before. No subscription is needed.

## Prometheus metrics

With `NUXT_METRICS_TOKEN`, `GET /metrics` exposes requests and their durations, bytes served, processing queues, storage, memory and open alerts (`surgemedia_alert_active`). The repository provides a [Prometheus configuration, alert rules and a Grafana dashboard](https://github.com/mahmoud-nb/surge-media/tree/main/docker/monitoring).

## Logs

Logs go to standard output. With `NUXT_LOG_FORMAT=json`, each line is a JSON object with a stable code (`event`) that Loki, Datadog or Elastic can filter on. They hold no email address, no visitor IP address and no file name.

To alert from your log tool rather than by email, filter on `ops.alert.opened`:

```text
{service_name="surge-media"} | json | event="ops.alert.opened"
```

## OpenTelemetry traces

A trace shows where the time of a request or a video goes: database, storage, image transformation, ffmpeg. Traces are off by default. To send them to your collector (Tempo, Jaeger or a service that accepts OTLP):

```bash
NUXT_TRACING_ENABLED=on
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

Traces leave your installation. They hold no IP address, email, file name or requested address, but they do keep internal identifiers and the text of SQL queries, without their values.

## Going further

The [installation guide](https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#14-health-checks-and-monitoring) describes every variable, the list of metrics, the message format and a complete example with Grafana, Loki and Tempo.
