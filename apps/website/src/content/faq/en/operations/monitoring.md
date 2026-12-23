---
question: "How do I monitor an instance?"
order: 6
status: available
keywords: ["monitoring","healthcheck","probe","metrics","prometheus","grafana","logs","json","loki","alerts","opentelemetry","traces"]
related:
  - label: "Monitoring guide"
    href: "/guides/monitoring/"
  - label: "Installation guide, monitoring"
    href: "https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#14-health-checks-and-monitoring"
  - label: "Statistics guide"
    href: "/guides/statistics/"
---
The `/api/health` probe checks the database, the storage and image processing, and reports the state of the video and audio queue; the Docker image uses it as its `HEALTHCHECK`. Logs go to standard output, as text or as JSON (`NUXT_LOG_FORMAT=json`): one line per event, with a stable code that your collector (Loki, Datadog, Elastic) can filter on, in French or English. They contain no email address and no client IP address.

`GET /metrics` exposes Prometheus metrics, protected by a token (`NUXT_METRICS_TOKEN`): requests and durations by area (delivery, API, admin), bytes served, image queue, video and audio jobs, storage, SQLite pressure, event loop delay, memory and CPU. The repository ships a Prometheus configuration, alert rules and an example Grafana dashboard.

The server also watches itself. Every minute, it checks the disk, the storage, the database, video and audio processing, webhooks, 5xx errors and the license, and warns subscribed administrators by email, or your tool through a signed webhook: when a problem appears, every day while it lasts, then when it is over. A stopped server warns nobody: keep an external probe on `/api/health`. To find out why something is slow, it can send OpenTelemetry traces to your collector (off by default).

The admin dashboard highlights what needs attention: expiring keys, an SQLite database under pressure, stopped video and audio processing, webhooks disabled after repeated failures (their owners also get an email). The Statistics page shows what the server delivers, and each API key or personal token shows its calls over the last 7 days. The figures can be exported as CSV, and each user can receive a monthly report by email.
